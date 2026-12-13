//! `tunelle-engine --output file:<path> [--realtime]`: commands as JSON lines on stdin, events as JSON lines on stdout.
//! The samples go to the file as `f32` little endian, interleaved, so a test can compare them with the file that was decoded.
//! See docs/app/native-engine.md.
mod player;
mod protocol;
mod wav;

use player::Player;
use protocol::{Command, Event};
use std::fs::File;
use std::io::{self, BufRead, BufWriter, Write};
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

fn run(mut sink: impl Write, realtime: bool) {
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
            Some(Command::Load { path }) => match player.load(&path) {
                Ok(info) => emit(&Event::Loaded {
                    path,
                    duration: info.duration(),
                    sample_rate: info.sample_rate,
                    channels: info.channels,
                    bits_per_sample: info.bits,
                    float: info.float,
                }),
                Err(problem) => error(format!("cannot load {path}: {problem}")),
            },
            Some(Command::Play) if player.loaded() => player.playing = !player.at_end(),
            Some(Command::Play) => error("nothing is loaded"),
            Some(Command::Pause) => {
                player.playing = false;
                emit(&Event::Position { seconds: player.position() });
            }
            Some(Command::Stop) => player.stop(),
            Some(Command::Seek { seconds }) => {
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
                let bytes: Vec<u8> = samples.iter().flat_map(|sample| sample.to_le_bytes()).collect();
                if let Err(problem) = sink.write_all(&bytes).and_then(|()| sink.flush()) {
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
    let Some(target) = args.iter().position(|arg| arg == "--output").and_then(|at| args.get(at + 1)).and_then(|value| value.strip_prefix("file:")) else {
        eprintln!("usage: tunelle-engine --output file:<path> [--realtime]");
        std::process::exit(2);
    };
    match File::create(target) {
        Ok(file) => run(BufWriter::new(file), realtime),
        Err(problem) => {
            eprintln!("cannot create {target}: {problem}");
            std::process::exit(1);
        }
    }
}
