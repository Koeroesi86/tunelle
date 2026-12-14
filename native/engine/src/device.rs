//! Output to a sound device through cpal, at the rate and channel count of the file where the device has them. See docs/app/native-engine.md.
use crate::protocol::{DeviceInfo, Event};
use crate::sink::Sink;
use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use cpal::{Device, ErrorKind, FromSample, SampleFormat, SizedSample, Stream, StreamConfig};
use std::collections::VecDeque;
use std::ffi::OsString;
use std::io;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::mpsc::{sync_channel, Receiver, SyncSender, TrySendError};
use std::sync::Arc;
use std::time::Duration;

const QUEUED_CHUNKS: usize = 4;
/// Longer than the queue and the buffer of a device hold
const TAIL: Duration = Duration::from_millis(200);
/// How often a full queue is tried again
const FULL: Duration = Duration::from_millis(5);

/// Samples with the generation they belong to
type Chunk = (u64, Vec<f32>);

struct Output {
    stream: Stream,
    format: (u32, u16, SampleFormat),
    chunks: SyncSender<Chunk>,
}

pub struct DeviceSink {
    device: Device,
    output: Option<Output>,
    /// Raised to make the callback drop what is queued
    generation: Arc<AtomicU64>,
    /// Raised by the stream when its device is gone
    lost: Arc<AtomicBool>,
    /// Whether PipeWire is asked to run the hardware at the rate of the stream
    match_rate: bool,
    /// The `PULSE_PROP` the process was started with
    user_props: Option<OsString>,
}

/// The properties of the next stream: those of the user, and with a `rate` the one that makes PipeWire run at it
fn pulse_props(user: Option<OsString>, rate: Option<u32>) -> Option<OsString> {
    let Some(rate) = rate else { return user };
    let mut props = user.map_or_else(OsString::new, |mut user| {
        user.push(" ");
        user
    });
    props.push(format!("node.force-rate={rate}"));
    Some(props)
}

fn failed(problem: impl ToString) -> io::Error {
    io::Error::other(problem.to_string())
}

pub fn list() -> Vec<DeviceInfo> {
    let Ok(devices) = cpal::default_host().output_devices() else { return Vec::new() };
    devices.filter_map(|device| device.id().ok().map(|id| DeviceInfo { id: id.to_string(), label: device.to_string() })).collect()
}

fn find(id: Option<&str>) -> io::Result<Device> {
    let host = cpal::default_host();
    let device = match id {
        Some(id) => host.device_by_id(&id.parse().map_err(failed)?),
        None => host.default_output_device(),
    };
    device.ok_or_else(|| failed("no such output device"))
}

/// Float as the samples are rendered, else the widest integer: exact up to 24 bits, and 16 bit only for a 16 bit file
fn pick_format(supported: &[SampleFormat], bits: u16) -> Option<SampleFormat> {
    [SampleFormat::F32, SampleFormat::I32, SampleFormat::I24, SampleFormat::I16]
        .into_iter()
        .find(|format| supported.contains(format) && (*format != SampleFormat::I16 || bits <= 16))
}

/// What one configuration of a device plays
#[derive(Debug, Clone, Copy)]
struct Range {
    channels: u16,
    min: u32,
    max: u32,
    format: SampleFormat,
}

/// The rate, channel count and sample format to open for a file: its own where the device has them, else the rate of the device
/// (as Chromium does) or the nearest one, and two channels
fn pick(ranges: &[Range], default_rate: u32, rate: u32, channels: u16, bits: u16) -> Option<(u32, u16, SampleFormat)> {
    [channels.min(2), 2].into_iter().find_map(|channels| {
        let fitting: Vec<&Range> = ranges.iter().filter(|range| range.channels == channels).collect();
        let mut rates = vec![rate, default_rate];
        let mut nearest: Vec<u32> = fitting.iter().map(|range| rate.clamp(range.min, range.max)).collect();
        nearest.sort_by_key(|other| other.abs_diff(rate));
        rates.extend(nearest);
        rates.into_iter().find_map(|rate| {
            let supported: Vec<SampleFormat> =
                fitting.iter().filter(|range| (range.min..=range.max).contains(&rate)).map(|range| range.format).collect();
            pick_format(&supported, bits).map(|format| (rate, channels, format))
        })
    })
}

fn build<T: SizedSample + FromSample<f32>>(
    device: &Device,
    config: StreamConfig,
    queue: Receiver<Chunk>,
    generation: Arc<AtomicU64>,
    lost: Arc<AtomicBool>,
) -> Result<Stream, cpal::Error> {
    let mut pending: VecDeque<f32> = VecDeque::new();
    let mut current = generation.load(Ordering::Acquire);
    device.build_output_stream(
        config,
        move |data: &mut [T], _: &cpal::OutputCallbackInfo| {
            let wanted = generation.load(Ordering::Acquire);
            if wanted != current {
                pending.clear();
                current = wanted;
            }
            while pending.len() < data.len() {
                let Ok((of, chunk)) = queue.try_recv() else { break };
                if of == current {
                    pending.extend(chunk);
                }
            }
            for sample in data {
                *sample = T::from_sample(pending.pop_front().unwrap_or(0.0));
            }
        },
        move |problem| match problem.kind() {
            ErrorKind::DeviceNotAvailable | ErrorKind::StreamInvalidated => {
                if !lost.swap(true, Ordering::AcqRel) {
                    crate::emit(&Event::DeviceLost);
                }
            }
            _ => eprintln!("stream: {problem}"),
        },
        None,
    )
}

impl DeviceSink {
    pub fn new(id: Option<&str>) -> io::Result<Self> {
        let user_props = std::env::var_os("PULSE_PROP");
        Ok(DeviceSink { device: find(id)?, output: None, generation: Arc::default(), lost: Arc::default(), match_rate: false, user_props })
    }
}

impl Sink for DeviceSink {
    fn open(&mut self, sample_rate: u32, channels: u16, bits: u16) -> io::Result<(u32, u16)> {
        let ranges: Vec<Range> = self
            .device
            .supported_output_configs()
            .map_err(failed)?
            .map(|range| Range { channels: range.channels(), min: range.min_sample_rate(), max: range.max_sample_rate(), format: range.sample_format() })
            .collect();
        let default_rate = self.device.default_output_config().map_or(sample_rate, |config| config.sample_rate());
        let (sample_rate, channels, format) = pick(&ranges, default_rate, sample_rate, channels, bits)
            .ok_or_else(|| failed(format!("the device does not play a {bits} bit file of {channels} channels")))?;
        // the stream of a lost device is dead, the same device may be back
        if self.lost.swap(false, Ordering::AcqRel) {
            self.output = None;
        }
        // the stream of the same format goes on, so a queued track follows without a gap
        if self.output.as_ref().is_some_and(|output| output.format == (sample_rate, channels, format)) {
            return Ok((sample_rate, channels));
        }
        // the end of the last track is heard before the device is let go, which one held exclusively has to be before it opens again
        if self.output.is_some() {
            std::thread::sleep(TAIL);
        }
        self.output = None;
        let config = StreamConfig { channels, sample_rate, buffer_size: cpal::BufferSize::Default };
        let (chunks, queue) = sync_channel(QUEUED_CHUNKS);
        let (generation, lost) = (self.generation.clone(), self.lost.clone());
        // read by the PulseAudio plugin of ALSA for each stream it opens. See docs/app/native-engine-device.md
        match pulse_props(self.user_props.clone(), self.match_rate.then_some(sample_rate)) {
            Some(props) => std::env::set_var("PULSE_PROP", props),
            None => std::env::remove_var("PULSE_PROP"),
        }
        let stream = match format {
            SampleFormat::F32 => build::<f32>(&self.device, config, queue, generation, lost),
            SampleFormat::I32 => build::<i32>(&self.device, config, queue, generation, lost),
            SampleFormat::I24 => build::<cpal::I24>(&self.device, config, queue, generation, lost),
            _ => build::<i16>(&self.device, config, queue, generation, lost),
        }
        .map_err(failed)?;
        stream.pause().ok();
        self.output = Some(Output { stream, format: (sample_rate, channels, format), chunks });
        Ok((sample_rate, channels))
    }

    fn write(&mut self, samples: Vec<f32>) -> io::Result<()> {
        let output = self.output.as_ref().ok_or_else(|| failed("the device is not open"))?;
        let mut chunk = (self.generation.load(Ordering::Acquire), samples);
        // the callback of a lost device takes nothing more, so a full queue is not waited for without looking
        loop {
            if self.lost() {
                return Err(failed("the device is gone"));
            }
            match output.chunks.try_send(chunk) {
                Ok(()) => return Ok(()),
                Err(TrySendError::Full(returned)) => chunk = returned,
                Err(problem) => return Err(failed(problem)),
            }
            std::thread::sleep(FULL);
        }
    }

    fn pause(&mut self) {
        if let Some(output) = &self.output {
            output.stream.pause().ok();
        }
    }

    fn resume(&mut self) {
        if let Some(output) = &self.output {
            output.stream.play().ok();
        }
    }

    fn discard(&mut self) {
        self.generation.fetch_add(1, Ordering::AcqRel);
    }

    fn devices(&self) -> Vec<DeviceInfo> {
        list()
    }

    fn select(&mut self, id: Option<&str>) -> io::Result<()> {
        // one that is not found leaves the current device
        self.device = find(id)?;
        self.output = None;
        Ok(())
    }

    fn match_rate(&mut self, on: bool) -> bool {
        let on = on && cfg!(target_os = "linux");
        if on == self.match_rate {
            return false;
        }
        self.match_rate = on;
        self.output = None;
        true
    }

    fn lost(&self) -> bool {
        self.lost.load(Ordering::Acquire)
    }
}

impl Drop for DeviceSink {
    /// Lets the end of the last file be heard before the process exits
    fn drop(&mut self) {
        if self.output.is_some() {
            std::thread::sleep(TAIL);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn takes_16_bits_only_for_a_16_bit_file() {
        let formats = [SampleFormat::I16, SampleFormat::I32];
        assert_eq!(pick_format(&formats, 24), Some(SampleFormat::I32));
        assert_eq!(pick_format(&formats[..1], 24), None);
        assert_eq!(pick_format(&formats[..1], 16), Some(SampleFormat::I16));
    }

    #[test]
    fn adds_the_forced_rate_to_the_properties_of_the_user() {
        let user = || Some(OsString::from("media.role=music"));
        assert_eq!(pulse_props(None, None), None);
        assert_eq!(pulse_props(user(), None), user());
        assert_eq!(pulse_props(None, Some(44100)), Some("node.force-rate=44100".into()));
        assert_eq!(pulse_props(user(), Some(96000)), Some("media.role=music node.force-rate=96000".into()));
    }

    #[test]
    fn keeps_the_rate_of_the_file_where_the_device_has_it() {
        let ranges = [44100, 48000].map(|rate| Range { channels: 2, min: rate, max: rate, format: SampleFormat::I32 });
        let picked = |rate, channels| pick(&ranges, 48000, rate, channels, 24).map(|(rate, channels, _)| (rate, channels));
        assert_eq!(picked(44100, 2), Some((44100, 2)));
        assert_eq!(picked(96000, 6), Some((48000, 2)));
        assert_eq!(picked(22050, 1), Some((48000, 2)));
        assert_eq!(pick(&ranges[..1], 48000, 96000, 2, 24).map(|(rate, ..)| rate), Some(44100));
        assert_eq!(pick(&[], 48000, 44100, 2, 16), None);
    }
}
