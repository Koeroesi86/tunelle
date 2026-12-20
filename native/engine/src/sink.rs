//! Where the rendered samples go: a file that a test compares, or a sound device (the `device` feature).
use crate::protocol::DeviceInfo;
use std::fs::File;
use std::io::{self, BufWriter, Write};
use std::time::Duration;

pub trait Sink {
    /// Called for each file that is loaded, before its first samples: the rate and channel count that `write` takes for it
    fn open(&mut self, sample_rate: u32, channels: u16, _bits: u16) -> io::Result<(u32, u16)> {
        // more than two channels are mixed down, as the audio graph of the page does
        Ok((sample_rate, channels.min(2)))
    }
    /// Like `open`, for a track that takes over from the one that plays: an output that can go on in its own format does, so that there is no gap
    fn follow(&mut self, sample_rate: u32, channels: u16, bits: u16) -> io::Result<(u32, u16)> {
        self.open(sample_rate, channels, bits)
    }
    /// A device that the engine alone plays on, which opens again for a track of another depth
    fn held(&self) -> bool {
        false
    }
    /// Takes the next interleaved samples, and blocks while the output has enough of them
    fn write(&mut self, samples: Vec<f64>) -> io::Result<()>;
    fn pause(&mut self) {}
    fn resume(&mut self) {}
    /// How long the samples that were taken go on being heard
    fn tail(&self) -> Duration {
        Duration::ZERO
    }
    /// The frames, at `rate`, of what is queued and not heard yet, the buffer of the device not counted
    fn queued_frames(&self, rate: u32) -> usize {
        (self.queued().as_secs_f64() * f64::from(rate)).round() as usize
    }
    /// How long a full queue takes to be heard; the stream asks for what it plays at its pace, so it is full while rendering runs ahead
    fn queued(&self) -> Duration {
        Duration::ZERO
    }
    /// Drops the samples that were taken and not played yet
    fn discard(&mut self) {}
    /// The devices that `select` takes
    fn devices(&self) -> Vec<DeviceInfo> {
        Vec::new()
    }
    /// Plays on another device, which `open` has to be called for again
    fn select(&mut self, id: Option<&str>) -> io::Result<()> {
        // the default device is what is played on already
        match id {
            None => Ok(()),
            Some(_) => Err(io::Error::new(io::ErrorKind::Unsupported, "this output has no devices")),
        }
    }
    /// Whether the sound server is asked for the rate of each stream; true when `open` has to be called again for it
    fn match_rate(&mut self, _on: bool) -> bool {
        false
    }
    /// Whether the device went away while it played
    fn lost(&self) -> bool {
        false
    }
    /// Whether the stream is dead, so that it is opened again before it plays
    fn stale(&self) -> bool {
        self.lost()
    }
}

/// The file output writes at the rate of the file, or at `rate` as a device that has only that one does, which makes the engine convert
struct FileSink {
    file: BufWriter<File>,
    rate: Option<u32>,
}

impl Sink for FileSink {
    fn open(&mut self, sample_rate: u32, channels: u16, _bits: u16) -> io::Result<(u32, u16)> {
        Ok((self.rate.unwrap_or(sample_rate), channels.min(2)))
    }
    fn write(&mut self, samples: Vec<f64>) -> io::Result<()> {
        let bytes: Vec<u8> = samples.iter().flat_map(|sample| (*sample as f32).to_le_bytes()).collect();
        self.file.write_all(&bytes)?;
        self.file.flush()
    }
}

pub fn create(target: &str, rate: Option<u32>) -> io::Result<Box<dyn Sink>> {
    if let Some(path) = target.strip_prefix("file:") {
        return Ok(Box::new(FileSink { file: BufWriter::new(File::create(path)?), rate }));
    }
    #[cfg(feature = "device")]
    if target == "device" || target.starts_with("device:") {
        return Ok(Box::new(crate::device::DeviceSink::new(target.strip_prefix("device:"))?));
    }
    Err(io::Error::new(io::ErrorKind::Unsupported, "this output is not built into the engine"))
}

pub fn list_devices() {
    #[cfg(feature = "device")]
    crate::device::list().iter().for_each(|device| println!("{}\t{}", device.id, device.label));
    #[cfg(not(feature = "device"))]
    eprintln!("this engine is built without the device feature");
}
