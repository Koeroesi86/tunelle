//! `tunelle-engine --output file:<path>|device|device:<id> [--realtime]`: commands as JSON lines on stdin, events on stdout.
//! A file gets `f32` little endian, interleaved, so a test can compare it with the file that was decoded.
//! See docs/app/native-engine.md.
#[cfg(feature = "device")]
mod device;
mod player;
mod protocol;
mod sink;
mod wav;

use player::Player;
use protocol::{Command, Event};
use sink::Sink;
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

fn run(mut sink: Box<dyn Sink>, realtime: bool) {
    let (sender, receiver) = mpsc::channel::<Command>();
    std::thread::spawn(move || {
        for line in io::stdin().lock().lines().map_while(Result::ok) {
            match serde_json::from_str::<Command>(&line) {
                Ok(command) => {
                    if sender.send(command).is_err() {
                        break;
                    }
                }
                Err(problem) => error(format!("bad command: {problem}")),
            }
        }
        let _ = sender.send(Command::Quit);
    });

    let mut player = Player::new();
    let mut since_position = 0.0;
    emit(&Event::Ready);
    loop {
        let command = if player.playing { receiver.try_recv().ok() } else { receiver.recv().ok().or(Some(Command::Quit)) };
        match command {
            Some(Command::Quit) => break,
            Some(Command::Load { path }) => {
                sink.discard();
                match player.load(&path).and_then(|info| sink.open(info.sample_rate, info.channels, info.bits).map(|()| info)) {
                    Ok(info) => emit(&Event::Loaded {
                        path,
                        duration: info.duration(),
                        sample_rate: info.sample_rate,
                        channels: info.channels,
                        bits_per_sample: info.bits,
                        float: info.float,
                    }),
                    Err(problem) => {
                        player.stop();
                        error(format!("cannot load {path}: {problem}"));
                    }
                }
            }
            Some(Command::Play) if player.loaded() => {
                player.playing = !player.at_end();
                sink.resume();
            }
            Some(Command::Play) => error("nothing is loaded"),
            Some(Command::Pause) => {
                player.playing = false;
                sink.pause();
                emit(&Event::Position { seconds: player.position() });
            }
            Some(Command::Stop) => {
                sink.discard();
                player.stop();
            }
            Some(Command::Seek { seconds }) => {
                sink.discard();
                player.seek(seconds);
                emit(&Event::Position { seconds: player.position() });
            }
            Some(Command::Volume { value }) => player.set_volume(value),
            None => {}
        }
        if !player.playing {
            continue;
        }
        let started = Instant::now();
        let chunk_seconds = CHUNK_FRAMES as f64 / player.sample_rate();
        match player.render(CHUNK_FRAMES) {
            Ok(samples) => {
                if let Err(problem) = sink.write(samples) {
                    error(format!("cannot write: {problem}"));
                    player.playing = false;
                }
            }
            Err(problem) => {
                error(format!("cannot read: {problem}"));
                player.playing = false;
            }
        }
        if realtime {
            std::thread::sleep(Duration::from_secs_f64(chunk_seconds).saturating_sub(started.elapsed()));
        }
        since_position += chunk_seconds;
        if player.at_end() {
            player.playing = false;
            emit(&Event::Position { seconds: player.position() });
            emit(&Event::Ended);
        } else if since_position >= POSITION_EVERY {
            since_position = 0.0;
            emit(&Event::Position { seconds: player.position() });
        }
    }
}

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let realtime = args.iter().any(|arg| arg == "--realtime");
    if args.iter().any(|arg| arg == "--list-devices") {
        return sink::list_devices();
    }
    let Some(target) = args.iter().position(|arg| arg == "--output").and_then(|at| args.get(at + 1)) else {
        eprintln!("usage: tunelle-engine --output file:<path>|device|device:<id> [--realtime] | --list-devices");
        std::process::exit(2);
    };
    match sink::create(target) {
        Ok(sink) => run(sink, realtime),
        Err(problem) => {
            eprintln!("cannot open {target}: {problem}");
            std::process::exit(1);
        }
    }
}
