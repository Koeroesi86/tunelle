//! `tunelle-engine --output file:<path>|device|device:<id> [--realtime] [--rate <hz>, for a file]`: commands as JSON lines on stdin, events on stdout.
//! A file gets `f32` little endian, interleaved, so a test can compare it with the file that was decoded.
//! See docs/app/native-engine.md.
mod convert;
#[cfg(any(feature = "device", test))]
mod dither;
#[cfg(feature = "device")]
mod device;
#[cfg(all(feature = "device", target_os = "macos"))]
mod hog;
#[cfg(all(feature = "device", target_os = "linux"))]
mod linux;
#[cfg(all(feature = "device", any(target_os = "macos", test)))]
mod physical;
mod effects;
mod player;
mod protocol;
mod sink;
mod source;
mod spectrum;
mod tail;
mod wav;
#[cfg(all(feature = "device", windows))]
mod wasapi;
#[cfg(all(feature = "device", any(windows, test)))]
mod wave;

use player::Player;
use protocol::{Command, Event};
use sink::Sink;
use tail::Tail;
use wav::WavInfo;
use std::io::{self, BufRead, Write};
use std::sync::mpsc;
use std::time::{Duration, Instant};

const CHUNK_FRAMES: usize = 1024;
const POSITION_EVERY: f64 = 0.25;

fn emit(event: &Event) {
    let mut out = io::stdout().lock();
    if let Ok(line) = serde_json::to_string(event) {
        let _ = writeln!(out, "{line}");
        let _ = out.flush();
    }
}

fn error(message: impl ToString) {
    emit(&Event::Error { message: message.to_string() });
}

/// The output failed, so what was played is not heard: the host stops playing
fn playback_failed(message: impl ToString) {
    emit(&Event::PlaybackFailed { message: message.to_string() });
}

/// Without a header there is no position, and a 0 would replace the one that the host keeps
fn emit_position(player: &Player) {
    if player.info().is_some() {
        emit(&Event::Position { seconds: player.position() });
    }
}

fn read_commands(mut input: impl BufRead, sender: mpsc::Sender<Command>) -> io::Result<()> {
    let mut line = String::new();
    while input.read_line(&mut line)? > 0 {
        match serde_json::from_str::<Command>(&line) {
            Ok(mut command) => {
                if let Command::Data { length, bytes, .. } = &mut command {
                    bytes.resize(*length, 0);
                    input.read_exact(bytes)?;
                }
                if sender.send(command).is_err() {
                    break;
                }
            }
            Err(problem) => error(format!("bad command: {problem}")),
        }
        line.clear();
    }
    Ok(())
}

/// Opens the output again for a loaded track, at the position that is rendered next; the queued samples of the old one are lost
fn reopen(player: &mut Player, sink: &mut dyn Sink) -> io::Result<()> {
    let Some(info) = player.info() else { return Ok(()) };
    let (rate, channels) = sink.open(info.sample_rate, info.channels, player.depth())?;
    player.set_output(rate, channels);
    player.set_held(sink.held());
    if player.playing {
        sink.resume();
    }
    Ok(())
}

/// A device that was lost or stalled is opened again, and may come back with another format
fn play(player: &mut Player, sink: &mut dyn Sink) -> io::Result<()> {
    player.playing = !player.at_end();
    if sink.stale() {
        return reopen(player, sink);
    }
    sink.resume();
    Ok(())
}

fn switch(player: &mut Player, sink: &mut dyn Sink, id: Option<&str>) -> io::Result<()> {
    sink.select(id)?;
    reopen(player, sink)
}

fn match_rate(player: &mut Player, sink: &mut dyn Sink, on: bool) -> io::Result<()> {
    if !sink.match_rate(on) {
        return Ok(());
    }
    reopen(player, sink)
}

/// Opens the output for a track whose format is known, and says so
fn opened(player: &mut Player, sink: &mut dyn Sink, info: io::Result<WavInfo>) {
    let path = player.path().to_string();
    let info = match info {
        Ok(info) => info,
        Err(problem) => {
            player.stop();
            return error(format!("cannot load {path}: {problem}"));
        }
    };
    let output = if player.take_followed() {
        sink.follow(info.sample_rate, info.channels, player.depth())
    } else {
        sink.open(info.sample_rate, info.channels, player.depth())
    };
    let (rate, channels) = match output {
        Ok(output) => output,
        Err(problem) => {
            player.stop();
            return playback_failed(format!("cannot open the device: {problem}"));
        }
    };
    player.set_output(rate, channels);
    player.set_held(sink.held());
    // a `play` can come before the header of a track that the host sends, and the output is opened paused
    if player.playing {
        sink.resume();
    }
    emit(&Event::Loaded {
        path,
        duration: (!player.live()).then(|| info.duration()),
        sample_rate: info.sample_rate,
        channels: info.channels,
        bits_per_sample: info.bits,
        float: info.float,
    });
}

/// Nothing is rendered while the header is awaited, when the output may not be open yet
fn write(sink: &mut dyn Sink, samples: Vec<f64>) -> io::Result<()> {
    if samples.is_empty() {
        return Ok(());
    }
    sink.write(samples)
}

fn run(mut sink: Box<dyn Sink>, realtime: bool) {
    let (sender, receiver) = mpsc::channel::<Command>();
    std::thread::spawn(move || {
        if let Err(problem) = read_commands(io::stdin().lock(), sender.clone()) {
            error(format!("cannot read the commands: {problem}"));
        }
        let _ = sender.send(Command::Quit);
    });

    let mut player = Player::new();
    let mut since_position = 0.0;
    // playing, but the bytes of the host are not there yet
    let mut waiting = false;
    // when the next chunk of `--realtime` is due, so an oversleep is made up. See docs/app/native-engine.md
    let mut due: Option<Instant> = None;
    let mut tail = Tail::default();
    emit(&Event::Ready);
    loop {
        while let Some((id, offset, bytes)) = player.want() {
            emit(&Event::Need { id, offset, bytes });
        }
        // a pause or a wait for bytes is not to be caught up with
        if !player.playing || waiting {
            due = None;
        }
        let command = if player.playing && !waiting { receiver.try_recv().ok() } else { tail.wait(&receiver) };
        match command {
            Some(Command::Quit) => break,
            Some(Command::Load { path, id, size, depth, next: Some(next) }) => {
                if let Err(problem) = player.queue(&path, id.map(|id| (id, size)), next.gain) {
                    error(format!("cannot load {path}: {problem}"));
                }
                player.set_depth(depth, true);
            }
            Some(Command::Load { path, id, size, depth, next: None }) => {
                tail.cancel();
                sink.discard();
                sink.pause();
                match id {
                    Some(id) => {
                        player.load_from_host(&path, id, size);
                        player.set_depth(depth, false);
                    }
                    None => match player.load(&path) {
                        Ok(info) => {
                            player.set_depth(depth, false);
                            opened(&mut player, sink.as_mut(), Ok(info));
                        }
                        Err(problem) => error(format!("cannot load {path}: {problem}")),
                    },
                }
            }
            Some(Command::Unqueue) => player.unqueue(),
            Some(Command::Data { id, offset, bytes, .. }) => match player.receive(id, offset, &bytes) {
                Some((_, false, info)) => opened(&mut player, sink.as_mut(), info),
                Some((path, true, Err(problem))) => {
                    player.unqueue();
                    error(format!("cannot load {path}: {problem}"));
                }
                _ => {}
            },
            Some(Command::Play) if player.loaded() => {
                match play(&mut player, sink.as_mut()) {
                    Ok(()) => tail.resume(sink.tail()),
                    Err(problem) => {
                        player.playing = false;
                        playback_failed(format!("cannot open the device: {problem}"));
                    }
                }
            }
            Some(Command::Play) => error("nothing is loaded"),
            Some(Command::Pause) => {
                tail.pause();
                player.playing = false;
                sink.pause();
                emit_position(&player);
            }
            Some(Command::Stop) => {
                tail.cancel();
                sink.discard();
                player.stop();
            }
            // not even the queued samples are dropped for a seek that a live stream can not do
            Some(Command::Seek { .. }) if player.live() => {}
            Some(Command::Seek { seconds }) => {
                sink.discard();
                player.seek(seconds);
                // a track whose end is still heard plays on from there
                player.playing |= tail.cancel();
                emit_position(&player);
            }
            Some(Command::Volume { value }) => player.set_volume(value),
            Some(Command::Gain { value }) => player.effects.set_gain(value, player.playing),
            Some(Command::Equalizer { bands }) => player.effects.set_bands(bands),
            Some(Command::Spectrum) => emit(&Event::Spectrum { bins: player.effects.spectrum.bins(sink.queued_frames(player.output_format().0)) }),
            Some(Command::Devices) => emit(&Event::Devices { devices: sink.devices() }),
            Some(Command::Device { id }) => {
                if let Err(problem) = switch(&mut player, sink.as_mut(), id.as_deref()) {
                    player.playing = false;
                    playback_failed(format!("cannot change the device: {problem}"));
                }
            }
            Some(Command::MatchRate { on }) => {
                if let Err(problem) = match_rate(&mut player, sink.as_mut(), on) {
                    player.playing = false;
                    playback_failed(format!("cannot open the device: {problem}"));
                }
            }
            None => {}
        }
        waiting = false;
        if !player.playing {
            continue;
        }
        let started = Instant::now();
        let mut rendered = 0.0;
        match player.render(CHUNK_FRAMES) {
            Ok(samples) => {
                waiting = samples.is_empty() && player.awaits_bytes();
                let (rate, channels) = player.output_format();
                rendered = (samples.len() / usize::from(channels)) as f64 / f64::from(rate);
                if let Err(problem) = write(sink.as_mut(), samples) {
                    // `deviceLost` has said it
                    if !sink.lost() {
                        playback_failed(format!("cannot write: {problem}"));
                    }
                    player.playing = false;
                }
            }
            Err(problem) => {
                playback_failed(format!("cannot read: {problem}"));
                player.playing = false;
            }
        }
        if realtime {
            let next = due.unwrap_or(started) + Duration::from_secs_f64(rendered);
            std::thread::sleep(next.saturating_duration_since(Instant::now()));
            due = Some(next);
        }
        since_position += rendered;
        if player.at_end() {
            emit(&Event::Position { seconds: player.position() });
            if player.advance() {
                since_position = 0.0;
                emit(&Event::Advanced { path: player.path().to_string() });
                // one whose header is still awaited is opened when it comes
                if let Some(info) = player.info() {
                    opened(&mut player, sink.as_mut(), Ok(info));
                }
            } else {
                player.playing = false;
                tail.start(sink.tail());
            }
        } else if since_position >= POSITION_EVERY {
            since_position = 0.0;
            emit(&Event::Position { seconds: player.position() });
        }
    }
}

/// `--restore-format <uid> <json of the format>`: puts the format that an engine that died had changed back, and ends
#[cfg(all(feature = "device", target_os = "macos"))]
fn restore_format(uid: Option<&String>, format: Option<&String>) {
    let parsed = format.map(|format| serde_json::from_str::<protocol::DeviceFormat>(format));
    let (Some(uid), Some(Ok(format))) = (uid, parsed) else {
        eprintln!("usage: tunelle-engine --restore-format <uid> <json of the format>");
        std::process::exit(2);
    };
    if let Err(problem) = hog::restore_format(uid, &format) {
        eprintln!("cannot restore the format of the device: {problem}");
        std::process::exit(1);
    }
}

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let realtime = args.iter().any(|arg| arg == "--realtime");
    if args.iter().any(|arg| arg == "--list-devices") {
        return sink::list_devices();
    }
    #[cfg(all(feature = "device", target_os = "macos"))]
    if let Some(at) = args.iter().position(|arg| arg == "--restore-format") {
        return restore_format(args.get(at + 1), args.get(at + 2));
    }
    let Some(target) = args.iter().position(|arg| arg == "--output").and_then(|at| args.get(at + 1)) else {
        eprintln!("usage: tunelle-engine --output file:<path>|device|device:<id> [--realtime] | --list-devices");
        std::process::exit(2);
    };
    let rate = args.iter().position(|arg| arg == "--rate").and_then(|at| args.get(at + 1)).and_then(|value| value.parse().ok());
    match sink::create(target, rate) {
        Ok(sink) => run(sink, realtime),
        Err(problem) => {
            eprintln!("cannot open {target}: {problem}");
            std::process::exit(1);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[derive(Default)]
    struct Fake {
        written: usize,
        resumed: bool,
        opened: usize,
        matching: bool,
        lost: bool,
        rate: Option<u32>,
        followed: usize,
    }

    impl Sink for Fake {
        fn write(&mut self, _samples: Vec<f64>) -> io::Result<()> {
            self.written += 1;
            Ok(())
        }
        fn resume(&mut self) {
            self.resumed = true;
        }
        fn open(&mut self, sample_rate: u32, channels: u16, _bits: u16) -> io::Result<(u32, u16)> {
            self.opened += 1;
            self.lost = false;
            Ok((self.rate.unwrap_or(sample_rate), channels))
        }
        fn follow(&mut self, _sample_rate: u32, channels: u16, _bits: u16) -> io::Result<(u32, u16)> {
            self.followed += 1;
            Ok((4, channels))
        }
        fn lost(&self) -> bool {
            self.lost
        }
        fn match_rate(&mut self, on: bool) -> bool {
            std::mem::replace(&mut self.matching, on) != on
        }
    }

    #[test]
    fn writes_nothing_while_there_are_no_samples() {
        let mut sink = Fake::default();
        write(&mut sink, Vec::new()).unwrap();
        write(&mut sink, vec![0.0, 0.0]).unwrap();
        assert_eq!(sink.written, 1);
    }

    #[test]
    fn resumes_an_output_that_opens_after_play() {
        let mut sink = Fake::default();
        let mut player = Player::new();
        player.load_from_host("station", 1, None);
        player.playing = true;
        player.want();
        let header = wav::build_wav(1, 2, 16, false, &[]);
        let (_, _, info) = player.receive(1, 0, &header).unwrap();
        opened(&mut player, &mut sink, info);
        assert!(sink.resumed);
    }

    #[test]
    fn plays_on_a_lost_device_in_the_format_it_comes_back_with() {
        let mut sink = Fake::default();
        let mut player = Player::new();
        player.load_from_host("station", 1, None);
        player.want();
        let header = wav::build_wav(1, 4, 16, false, &[0; 8]);
        player.receive(1, 0, &header).unwrap().2.unwrap();
        player.set_output(4, 1);
        (sink.lost, sink.rate) = (true, Some(8));
        play(&mut player, &mut sink).unwrap();
        assert_eq!((sink.opened, player.output_format()), (1, (8, 1)));
        assert!(player.playing && sink.resumed);
    }

    #[test]
    fn brings_a_track_that_takes_over_to_the_output_with_follow_and_a_loaded_one_with_open() {
        let mut sink = Fake::default();
        let mut player = Player::new();
        let header = wav::build_wav(1, 8, 16, false, &[0; 4]);
        player.load_from_host("first", 1, Some(header.len() as u64));
        player.want();
        let (_, _, info) = player.receive(1, 0, &header).unwrap();
        opened(&mut player, &mut sink, info);
        player.queue("second", Some((2, Some(header.len() as u64))), 1.0).unwrap();
        player.want();
        player.receive(2, 0, &header).unwrap().2.unwrap();
        assert!(player.advance());
        let info = player.info().unwrap();
        opened(&mut player, &mut sink, Ok(info));
        assert_eq!((sink.opened, sink.followed, player.output_format()), (1, 1, (4, 1)));
        // a track that is loaded next is not one that takes over
        let info = player.info().unwrap();
        opened(&mut player, &mut sink, Ok(info));
        assert_eq!((sink.opened, sink.followed), (2, 1));
    }

    #[test]
    fn opens_a_loaded_track_again_only_when_the_rate_matching_changes() {
        let mut sink = Fake::default();
        let mut player = Player::new();
        match_rate(&mut player, &mut sink, true).unwrap();
        assert_eq!(sink.opened, 0);
        player.load_from_host("station", 1, None);
        player.want();
        let header = wav::build_wav(1, 2, 16, false, &[]);
        player.receive(1, 0, &header).unwrap().2.unwrap();
        match_rate(&mut player, &mut sink, true).unwrap();
        assert_eq!(sink.opened, 0);
        match_rate(&mut player, &mut sink, false).unwrap();
        assert_eq!(sink.opened, 1);
    }
}
