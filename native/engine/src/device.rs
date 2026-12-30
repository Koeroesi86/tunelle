//! Output to a sound device, at the rate and channel count of the file where the device has them. Shared output goes through cpal,
//! exclusive output through `hog` (macOS) and `wasapi` (Windows). See docs/app/native-engine-device.md.
use crate::dither::Dither;
use crate::protocol::{DeviceInfo, Event};
use crate::sink::Sink;
use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use cpal::{Device, ErrorKind, FromSample, SampleFormat, SizedSample, Stream, StreamConfig};
use std::cell::RefCell;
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
/// A queue that stays full this long belongs to a stream that takes nothing more. See docs/app/native-engine-running.md
const STALLED: Duration = Duration::from_secs(5);
/// Counted in tries, not by the clock, which on Windows goes on while the computer sleeps
const TRIES: u128 = STALLED.as_millis() / FULL.as_millis();
/// The seconds the sound fades over where it is cut: a pause, a seek, another track. See docs/app/native-engine-running.md
const FADE: f64 = 0.005;
/// What a pause waits beyond the buffer of the device and the fade, for the callback that fades
const FADE_MARGIN: Duration = Duration::from_millis(30);
/// In front of the id of a device that is held for the engine alone
const EXCLUSIVE: &str = "exclusive:";
/// Whether this system lists its devices a second time as exclusive ones; on Linux ALSA's `hw:` devices are that already
const HAS_EXCLUSIVE: bool = cfg!(any(windows, target_os = "macos"));

/// What names the sink to the ALSA plugins of PulseAudio and of PipeWire
const SINK_VARIABLES: [&str; 2] = ["PULSE_SINK", "PIPEWIRE_NODE"];

/// Samples with the generation they belong to
type Chunk = (u64, Vec<f64>);

/// The rate, channel count and sample format of a stream
pub type Format = (u32, u16, SampleFormat);

/// A device that streams can be started on, one implementation for each way of holding it
pub trait Backend {
    /// What to open for a file of this format
    fn format(&self, rate: u32, channels: u16, bits: u16) -> io::Result<Format>;
    /// A paused stream that plays what comes out of the queue
    fn start(&self, format: Format, queue: Queue, lost: Lost) -> io::Result<Box<dyn Playing>>;
}

/// A stream that is let go of when it is dropped
pub trait Playing {
    fn play(&self);
    fn pause(&self);
}

impl Playing for Stream {
    fn play(&self) {
        StreamTrait::play(self).ok();
    }

    fn pause(&self) {
        StreamTrait::pause(self).ok();
    }
}

/// The samples on their way to a stream, which its thread takes
pub struct Queue {
    chunks: Receiver<Chunk>,
    /// Raised to drop what is queued
    generation: Arc<AtomicU64>,
    pending: VecDeque<f64>,
    current: u64,
    /// The microseconds from a callback of the device to when its samples are heard, as the device last told it
    delay: Arc<AtomicU64>,
    /// Raised to fade out and take no more, which a pause does
    muted: Arc<AtomicBool>,
    channels: usize,
    /// What the level changes by in one frame of a fade
    step: f64,
    /// 1 where the samples are heard as they are, 0 where nothing is
    level: f64,
    /// Whether samples were taken since the last drop, so that running out now is an underrun
    fed: bool,
    /// Raised when the queue ran out
    dry: Arc<AtomicBool>,
}

impl Queue {
    fn new(chunks: Receiver<Chunk>, generation: Arc<AtomicU64>, rate: u32, channels: u16) -> Self {
        let current = generation.load(Ordering::Acquire);
        let step = 1.0 / (f64::from(rate) * FADE);
        Queue { chunks, generation, pending: VecDeque::new(), current, delay: Arc::default(), muted: Arc::default(), channels: usize::from(channels), step, level: 1.0, fed: false, dry: Arc::default() }
    }

    fn refill(&mut self, wanted: usize) {
        while self.pending.len() < wanted {
            let Ok((of, chunk)) = self.chunks.try_recv() else { break };
            if of == self.current {
                self.pending.extend(chunk);
            }
        }
    }

    /// Fills the buffer of a device, with silence where there are no samples
    pub fn fill<T: SizedSample + FromSample<f64>>(&mut self, data: &mut [T]) {
        let wanted = self.generation.load(Ordering::Acquire);
        let muted = self.muted.load(Ordering::Acquire);
        let samples = data.len();
        // held beyond this buffer, so there is something to fade out when the rest is dropped
        let spare = (1.0 / self.step).ceil() as usize * self.channels;
        for (index, frame) in data.chunks_mut(self.channels).enumerate() {
            if wanted != self.current && (self.level == 0.0 || self.pending.len() < frame.len()) {
                self.pending.clear();
                self.current = wanted;
                self.level = 0.0;
                self.fed = false;
            }
            let heard = wanted == self.current && !muted;
            if heard && self.pending.len() < spare + frame.len() {
                self.refill(samples - index * self.channels + spare);
            }
            let left = self.pending.len() / self.channels;
            if heard && left == 0 && std::mem::take(&mut self.fed) {
                self.dry.store(true, Ordering::Release);
            }
            self.level = if heard { (self.level + self.step).min(1.0) } else { (self.level - self.step).max(0.0) };
            // what is left fades out where no more has come, which the next samples fade in from
            if heard {
                self.level = self.level.min(left as f64 * self.step);
            }
            let silent = !heard && self.level == 0.0;
            for sample in frame {
                let next = if silent { 0.0 } else { self.pending.pop_front().unwrap_or(0.0) };
                *sample = T::from_sample(next * self.level);
            }
            self.fed |= heard && left > 0;
        }
    }
}

/// Raised by a stream when its device is gone
#[derive(Clone, Default)]
pub struct Lost(Arc<AtomicBool>);

impl Lost {
    /// Says `deviceLost` once
    pub fn report(&self) {
        if !self.0.swap(true, Ordering::AcqRel) {
            crate::emit(&Event::DeviceLost);
        }
    }

    fn raised(&self) -> bool {
        self.0.load(Ordering::Acquire)
    }

    fn clear(&self) -> bool {
        self.0.swap(false, Ordering::AcqRel)
    }
}

struct Output {
    stream: Box<dyn Playing>,
    format: Format,
    chunks: SyncSender<Chunk>,
    /// The most samples of one chunk so far
    longest: usize,
    /// `Queue::delay` of the stream
    delay: Arc<AtomicU64>,
    /// `Queue::muted` of the stream
    muted: Arc<AtomicBool>,
    /// `Queue::dry` of the stream
    dry: Arc<AtomicBool>,
    playing: bool,
}

pub struct DeviceSink {
    // before the backend, so the stream is dropped before the device is let go
    output: Option<Output>,
    backend: Box<dyn Backend>,
    /// Raised to make the stream drop what is queued
    generation: Arc<AtomicU64>,
    lost: Lost,
    /// Set when the stream stopped taking samples without saying why, so it is not used again
    stalled: bool,
    /// Whether PipeWire is asked to run the hardware at the rate of the stream
    match_rate: bool,
    /// The `PULSE_PROP` the process was started with
    user_props: Option<OsString>,
    /// The sink of the sound server that was chosen
    sink: Option<OsString>,
    /// The `PULSE_SINK` and `PIPEWIRE_NODE` the process was started with
    user_sinks: [Option<OsString>; 2],
    /// Whether the device is one that the engine alone holds, where a track plays in its own format
    held: bool,
    dither: Dither,
}

/// The bits that samples are rounded to before a stream of this format, on a held device. 32 bit and float need no dither
fn dithered_bits(format: SampleFormat, held: bool) -> Option<u32> {
    match format {
        SampleFormat::I16 if held => Some(16),
        SampleFormat::I24 if held => Some(24),
        _ => None,
    }
}

/// Whether the device of this id is held for the engine: the exclusive entries, and the `hw:` devices of ALSA
fn is_held(id: Option<&str>) -> bool {
    id.is_some_and(|id| id.starts_with(EXCLUSIVE) || id.starts_with("alsa:hw:"))
}

/// Whether a stream of this format takes a file of `channels` channels and `bits` bits, the file's rate being resampled to it
fn takes(format: Format, channels: u16, bits: u16) -> bool {
    format.1 >= channels.min(2) && (format.2 != SampleFormat::I16 || bits <= 16)
}

/// ALSA has the back pair of 5.1 and 7.1 before the centre and the low frequency channel, a WAV after them
fn to_alsa_order(samples: &mut [f64], channels: u16) {
    if matches!(channels, 6 | 8) {
        samples.chunks_exact_mut(usize::from(channels)).for_each(|frame| frame[2..6].rotate_left(2));
    }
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

/// The sink of the sound server that the id of a device names
fn sink_of(id: Option<&str>) -> Option<OsString> {
    Some(id?.strip_prefix("pulse:")?.into())
}

/// Sets a variable that the sound server reads for each stream, or takes it away
fn set_or_remove(name: &str, value: Option<OsString>) {
    match value {
        Some(value) => std::env::set_var(name, value),
        None => std::env::remove_var(name),
    }
}

pub fn failed(problem: impl ToString) -> io::Error {
    io::Error::other(problem.to_string())
}

/// Each device followed by its exclusive entry, where the system has them
fn entries(devices: impl Iterator<Item = DeviceInfo>, exclusive: bool) -> Vec<DeviceInfo> {
    devices
        .flat_map(|device| {
            let held = exclusive.then(|| DeviceInfo { id: format!("{EXCLUSIVE}{}", device.id), label: device.label.clone() });
            [Some(device), held].into_iter().flatten()
        })
        .collect()
}

/// The host that streams are opened on. On Linux the default one of cpal would be the sound server, which the app plays on through ALSA
fn host() -> cpal::Host {
    #[cfg(target_os = "linux")]
    if let Ok(host) = cpal::host_from_id(cpal::HostId::Alsa) {
        return host;
    }
    cpal::default_host()
}

pub fn list() -> Vec<DeviceInfo> {
    let devices = cpal_devices();
    #[cfg(target_os = "linux")]
    let devices = crate::linux::offer(devices, crate::linux::sinks(), crate::linux::is_plugged);
    devices
}

fn cpal_devices() -> Vec<DeviceInfo> {
    let Ok(devices) = host().output_devices() else { return Vec::new() };
    entries(devices.filter_map(|device| device.id().ok().map(|id| DeviceInfo { id: id.to_string(), label: device.to_string() })), HAS_EXCLUSIVE)
}

fn find_device(id: Option<&str>) -> io::Result<Device> {
    let host = host();
    let device = match id {
        Some(id) => host.device_by_id(&id.parse().map_err(failed)?),
        None => host.default_output_device(),
    };
    device.ok_or_else(|| failed("no such output device"))
}

/// The default device, which has no id, is never an exclusive one
fn find(id: Option<&str>) -> io::Result<Box<dyn Backend>> {
    #[cfg(target_os = "linux")]
    if let Some(id) = id.filter(|id| id.starts_with(crate::linux::SERVER)) {
        if !crate::linux::sinks().iter().any(|sink| sink.id == id) {
            return Err(failed("no such output device"));
        }
        let plugin = crate::linux::plugin(&cpal_devices()).ok_or_else(|| failed("nothing plays on the sound server"))?;
        return Ok(Box::new(Shared::new(find_device(Some(plugin))?, false)));
    }
    match id.and_then(|id| id.strip_prefix(EXCLUSIVE)) {
        Some(id) => exclusive(id),
        None => Ok(Box::new(Shared::new(find_device(id)?, is_held(id)))),
    }
}

#[cfg(windows)]
fn exclusive(id: &str) -> io::Result<Box<dyn Backend>> {
    find_device(Some(id))?;
    Ok(Box::new(crate::wasapi::Exclusive::new(id)?))
}

#[cfg(target_os = "macos")]
fn exclusive(id: &str) -> io::Result<Box<dyn Backend>> {
    Ok(Box::new(crate::hog::Hogged::new(Shared::new(find_device(Some(id))?, true), id)?))
}

#[cfg(not(any(windows, target_os = "macos")))]
fn exclusive(_id: &str) -> io::Result<Box<dyn Backend>> {
    Err(failed("no such output device"))
}

/// A held device runs at the narrowest format that holds the bits of the track. A shared one takes float as the samples are rendered,
/// else the widest integer. 16 bit is only for a 16 bit track either way. See docs/app/native-engine-device.md
pub fn pick_format(supported: &[SampleFormat], bits: u16, held: bool) -> Option<SampleFormat> {
    use SampleFormat::{F32, I16, I24, I32};
    let preferred = match bits {
        _ if !held => [F32, I32, I24, I16],
        0..=16 => [I16, I24, I32, F32],
        17..=24 => [I24, I32, F32, I16],
        // `f32` holds 24 bits only, and a 32 bit integer device holds all of a float sample within full scale
        _ => [I32, F32, I24, I16],
    };
    preferred.into_iter().find(|format| supported.contains(format) && (*format != I16 || bits <= 16))
}

/// The answer of a device, or the last one it gave where it can not be asked now
fn remembered(asked: io::Result<Vec<Range>>, seen: &RefCell<Vec<Range>>) -> io::Result<Vec<Range>> {
    match asked {
        Ok(ranges) if !ranges.is_empty() => {
            seen.replace(ranges.clone());
            Ok(ranges)
        }
        other if seen.borrow().is_empty() => other,
        _ => Ok(seen.borrow().clone()),
    }
}

/// What one configuration of a device plays
#[derive(Debug, Clone, Copy)]
pub struct Range {
    pub channels: u16,
    pub min: u32,
    pub max: u32,
    pub format: SampleFormat,
}

/// The rate, channel count and sample format to open for a file: its own where the device has them, else the rate of the device
/// (as Chromium does) or the nearest one, and two channels. `surround` says that the counts of the ranges are those of the speakers
pub fn pick(ranges: &[Range], default_rate: u32, rate: u32, channels: u16, bits: u16, held: bool, surround: bool) -> io::Result<Format> {
    let own = (surround && matches!(channels, 4 | 6 | 8)).then_some(channels);
    let picked = own.into_iter().chain([channels.min(2), 2]).find_map(|channels| {
        let fitting: Vec<&Range> = ranges.iter().filter(|range| range.channels == channels).collect();
        let mut rates = vec![rate, default_rate];
        let mut nearest: Vec<u32> = fitting.iter().map(|range| rate.clamp(range.min, range.max)).collect();
        nearest.sort_by_key(|other| other.abs_diff(rate));
        rates.extend(nearest);
        rates.into_iter().find_map(|rate| {
            let supported: Vec<SampleFormat> =
                fitting.iter().filter(|range| (range.min..=range.max).contains(&rate)).map(|range| range.format).collect();
            pick_format(&supported, bits, held).map(|format| (rate, channels, format))
        })
    });
    picked.ok_or_else(|| failed(format!("the device does not play a {bits} bit file of {channels} channels")))
}

fn build<T: SizedSample + FromSample<f64>>(
    device: &Device,
    config: StreamConfig,
    mut queue: Queue,
    mut on_lost: impl FnMut() + Send + 'static,
) -> Result<Stream, cpal::Error> {
    device.build_output_stream(
        config,
        move |data: &mut [T], info: &cpal::OutputCallbackInfo| {
            // only the sound server of Linux has a buffer long enough to tell. See docs/app/native-engine-load.md
            if cfg!(target_os = "linux") {
                let times = info.timestamp();
                queue.delay.store(times.playback.duration_since(times.callback).as_micros() as u64, Ordering::Relaxed);
            }
            queue.fill(data)
        },
        move |problem| match problem.kind() {
            ErrorKind::DeviceNotAvailable | ErrorKind::StreamInvalidated => on_lost(),
            _ => eprintln!("stream: {problem}"),
        },
        None,
    )
}

/// A device that other applications play on too, through cpal
pub struct Shared {
    device: Device,
    /// A device that the engine alone plays on
    held: bool,
    /// What it took when it could last be asked: a `hw:` device of ALSA is busy while our own stream has it
    seen: RefCell<Vec<Range>>,
}

impl Shared {
    pub fn new(device: Device, held: bool) -> Self {
        Shared { device, held, seen: RefCell::default() }
    }

    /// A paused stream of cpal, which calls `on_lost` when its device is gone
    pub fn stream(&self, format: Format, queue: Queue, on_lost: impl FnMut() + Send + 'static) -> io::Result<Box<dyn Playing>> {
        let (sample_rate, channels, format) = format;
        let config = StreamConfig { channels, sample_rate, buffer_size: cpal::BufferSize::Default };
        let stream = match format {
            SampleFormat::F32 => build::<f32>(&self.device, config, queue, on_lost),
            SampleFormat::I32 => build::<i32>(&self.device, config, queue, on_lost),
            SampleFormat::I24 => build::<cpal::I24>(&self.device, config, queue, on_lost),
            _ => build::<i16>(&self.device, config, queue, on_lost),
        }
        .map_err(failed)?;
        Playing::pause(&stream);
        Ok(Box::new(stream))
    }
}

impl Backend for Shared {
    fn format(&self, rate: u32, channels: u16, bits: u16) -> io::Result<Format> {
        let asked = self.device.supported_output_configs().map_err(failed).map(|ranges| {
            ranges
                .map(|range| Range { channels: range.channels(), min: range.min_sample_rate(), max: range.max_sample_rate(), format: range.sample_format() })
                .collect()
        });
        let ranges = remembered(asked, &self.seen)?;
        let default_rate = self.device.default_output_config().map_or(rate, |config| config.sample_rate());
        // a sound server of Linux takes any count, whatever it plays to
        pick(&ranges, default_rate, rate, channels, bits, self.held, self.held || !cfg!(target_os = "linux"))
    }

    fn start(&self, format: Format, queue: Queue, lost: Lost) -> io::Result<Box<dyn Playing>> {
        self.stream(format, queue, move || lost.report())
    }
}

impl DeviceSink {
    pub fn new(id: Option<&str>) -> io::Result<Self> {
        let user_props = std::env::var_os("PULSE_PROP");
        Ok(DeviceSink { backend: find(id)?, output: None, generation: Arc::default(), lost: Lost::default(), stalled: false, match_rate: false, user_props, held: is_held(id), dither: Dither::default(), sink: sink_of(id), user_sinks: SINK_VARIABLES.map(std::env::var_os) })
    }
}

impl Sink for DeviceSink {
    fn held(&self) -> bool {
        self.held
    }

    /// A device that other applications play on goes on with its stream, so the next track follows without the pause of opening another; the
    /// track is brought to the rate of the stream. A device held for the engine, or a rate that is matched, opens at the rate of the file.
    fn follow(&mut self, sample_rate: u32, channels: u16, bits: u16) -> io::Result<(u32, u16)> {
        let kept = self.output.as_ref().map(|output| output.format).filter(|format| !self.held && !self.match_rate && !self.stale() && takes(*format, channels, bits));
        // with more than two channels on either side, only the count the device would be opened with goes on
        let kept = kept.filter(|format| format.1.max(channels) <= 2 || self.backend.format(sample_rate, channels, bits).is_ok_and(|wanted| wanted.1 == format.1));
        match kept {
            Some((rate, channels, _)) => Ok((rate, channels)),
            None => self.open(sample_rate, channels, bits),
        }
    }

    fn open(&mut self, sample_rate: u32, channels: u16, bits: u16) -> io::Result<(u32, u16)> {
        let format = self.backend.format(sample_rate, channels, bits)?;
        let (sample_rate, channels, _) = format;
        // the stream of a lost or stalled device is dead, the same device may be back
        if self.lost.clear() | std::mem::take(&mut self.stalled) {
            self.output = None;
        }
        // the stream of the same format goes on, so a queued track follows without a gap
        if self.output.as_ref().is_some_and(|output| output.format == format) {
            return Ok((sample_rate, channels));
        }
        // the end of the last track is heard before the device is let go, which one held exclusively has to be before it opens again
        if self.output.is_some() {
            std::thread::sleep(TAIL);
        }
        self.output = None;
        let (chunks, queue) = sync_channel(QUEUED_CHUNKS);
        // read by the PulseAudio plugin of ALSA for each stream it opens. See docs/app/native-engine-device.md
        set_or_remove("PULSE_PROP", pulse_props(self.user_props.clone(), self.match_rate.then_some(sample_rate)));
        // each plugin reads its own, and the name of a sink is that of its PipeWire node
        for (name, user) in SINK_VARIABLES.into_iter().zip(&self.user_sinks) {
            set_or_remove(name, self.sink.clone().or_else(|| user.clone()));
        }
        let queue = Queue::new(queue, self.generation.clone(), sample_rate, channels);
        let (delay, muted, dry) = (queue.delay.clone(), queue.muted.clone(), queue.dry.clone());
        let stream = self.backend.start(format, queue, self.lost.clone())?;
        self.output = Some(Output { stream, format, chunks, longest: 0, delay, muted, dry, playing: false });
        Ok((sample_rate, channels))
    }

    fn write(&mut self, mut samples: Vec<f64>) -> io::Result<()> {
        let output = self.output.as_mut().ok_or_else(|| failed("the device is not open"))?;
        if let Some(bits) = dithered_bits(output.format.2, self.held) {
            self.dither.apply(&mut samples, bits);
        }
        if cfg!(target_os = "linux") {
            to_alsa_order(&mut samples, output.format.1);
        }
        output.longest = output.longest.max(samples.len());
        // told from here, as the callback of the device is not to write
        if output.dry.swap(false, Ordering::AcqRel) && output.playing {
            eprintln!("underrun: the output ran out of samples");
        }
        let mut chunk = (self.generation.load(Ordering::Acquire), samples);
        // the callback of a lost device takes nothing more, so a full queue is not waited for without looking
        let mut tries = 0;
        loop {
            if self.lost.raised() {
                return Err(failed("the device is gone"));
            }
            match output.chunks.try_send(chunk) {
                Ok(()) => return Ok(()),
                Err(TrySendError::Full(returned)) => chunk = returned,
                Err(problem) => return Err(failed(problem)),
            }
            tries += 1;
            if tries > TRIES {
                self.stalled = true;
                return Err(failed("the device takes no more sound"));
            }
            std::thread::sleep(FULL);
        }
    }

    /// A stream that plays is faded out first, and stops once the fade has been heard
    fn pause(&mut self) {
        let Some(output) = &mut self.output else { return };
        if std::mem::take(&mut output.playing) {
            output.muted.store(true, Ordering::Release);
            std::thread::sleep(Duration::from_micros(output.delay.load(Ordering::Relaxed)) + Duration::from_secs_f64(FADE) + FADE_MARGIN);
        }
        output.stream.pause();
        // the queue of a track that ended ran out, which is no underrun
        output.dry.store(false, Ordering::Release);
    }

    fn resume(&mut self) {
        if let Some(output) = &mut self.output {
            output.playing = true;
            output.muted.store(false, Ordering::Release);
            output.stream.play();
        }
    }

    /// A full queue and the chunk the stream holds, then the buffer of the device
    fn tail(&self) -> Duration {
        match self.output {
            Some(_) => TAIL + self.queued(),
            None => Duration::ZERO,
        }
    }

    fn queued(&self) -> Duration {
        let Some(Output { format: (rate, channels, _), longest, delay, .. }) = &self.output else { return Duration::ZERO };
        Duration::from_secs_f64(((QUEUED_CHUNKS + 1) * longest / usize::from(*channels)) as f64 / f64::from(*rate))
            + Duration::from_micros(delay.load(Ordering::Relaxed))
    }

    fn discard(&mut self) {
        self.generation.fetch_add(1, Ordering::AcqRel);
        if let Some(output) = &self.output {
            output.dry.store(false, Ordering::Release);
        }
    }

    fn devices(&self) -> Vec<DeviceInfo> {
        list()
    }

    fn select(&mut self, id: Option<&str>) -> io::Result<()> {
        // one that is not found leaves the current device
        let backend = find(id)?;
        self.output = None;
        self.backend = backend;
        self.held = is_held(id);
        self.sink = sink_of(id);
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
        self.lost.raised()
    }

    fn stale(&self) -> bool {
        self.stalled || self.lost.raised()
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

    struct Silent;

    impl Playing for Silent {
        fn play(&self) {}
        fn pause(&self) {}
    }

    impl Backend for Silent {
        fn format(&self, rate: u32, channels: u16, _bits: u16) -> io::Result<Format> {
            Ok((rate, channels, SampleFormat::F32))
        }

        fn start(&self, _format: Format, _queue: Queue, _lost: Lost) -> io::Result<Box<dyn Playing>> {
            Ok(Box::new(Silent))
        }
    }

    #[test]
    fn hears_the_queued_samples_out_before_the_tail_is_over() {
        let mut sink =
            DeviceSink { output: None, backend: Box::new(Silent), generation: Arc::default(), lost: Lost::default(), stalled: false, match_rate: false, user_props: None, held: false, dither: Dither::default(), sink: None, user_sinks: [None, None] };
        assert_eq!(sink.tail(), Duration::ZERO);
        let queued = Output { stream: Box::new(Silent), format: (1000, 2, SampleFormat::F32), chunks: sync_channel(1).0, longest: 200, delay: Arc::default(), muted: Arc::default(), dry: Arc::default(), playing: false };
        sink.output = Some(queued);
        assert_eq!(sink.tail(), TAIL + Duration::from_millis(500));
        assert_eq!(sink.queued_frames(1000), 500);
        // dropping it would wait for a tail that no stream plays
        sink.output = None;
    }

    fn sink_playing(format: Format, held: bool, match_rate: bool) -> DeviceSink {
        let output = Output { stream: Box::new(Silent), format, chunks: sync_channel(1).0, longest: 0, delay: Arc::default(), muted: Arc::default(), dry: Arc::default(), playing: false };
        DeviceSink { output: Some(output), backend: Box::new(Silent), generation: Arc::default(), lost: Lost::default(), stalled: false, match_rate, user_props: None, held, dither: Dither::default(), sink: None, user_sinks: [None, None] }
    }

    #[test]
    fn dithers_what_a_held_device_cuts_to_16_or_24_bits() {
        let bits = |format| (dithered_bits(format, true), dithered_bits(format, false));
        assert_eq!((bits(SampleFormat::I16), bits(SampleFormat::I24)), ((Some(16), None), (Some(24), None)));
        assert_eq!((bits(SampleFormat::I32), bits(SampleFormat::F32)), ((None, None), (None, None)));
        let mut sink = sink_playing((48000, 2, SampleFormat::I16), true, false);
        let (chunks, queued) = sync_channel(1);
        sink.output.as_mut().unwrap().chunks = chunks;
        sink.write(vec![0.3 / 32768.0; 64]).unwrap();
        assert!(queued.recv().unwrap().1.iter().all(|sample| (sample * 32768.0).fract() == 0.0));
        sink.output = None;
    }

    #[test]
    fn goes_on_in_the_format_of_the_stream_for_a_track_that_follows() {
        let mut sink = sink_playing((48000, 2, SampleFormat::F32), false, false);
        assert_eq!(sink.follow(96000, 2, 24).unwrap(), (48000, 2));
        assert_eq!(sink.follow(44100, 1, 16).unwrap(), (48000, 2));
        // the stream was not opened again, which would have waited for its tail
        assert_eq!(sink.output.as_ref().map(|output| output.format), Some((48000, 2, SampleFormat::F32)));
        sink.output = None;
    }

    #[test]
    fn opens_at_the_rate_of_the_file_on_a_held_device_or_with_the_rate_matched() {
        for (held, match_rate) in [(true, false), (false, true)] {
            let mut sink = sink_playing((48000, 2, SampleFormat::F32), held, match_rate);
            let started = std::time::Instant::now();
            assert_eq!(sink.follow(96000, 2, 24).unwrap(), (96000, 2));
            assert!(started.elapsed() >= TAIL);
            sink.output = None;
        }
    }

    #[test]
    fn opens_again_when_the_stream_cannot_take_the_track() {
        assert!(takes((48000, 2, SampleFormat::I32), 6, 24));
        assert!(takes((48000, 1, SampleFormat::F32), 1, 24));
        assert!(!takes((48000, 1, SampleFormat::F32), 2, 24));
        assert!(!takes((48000, 2, SampleFormat::I16), 2, 24));
        assert!(takes((48000, 2, SampleFormat::I16), 2, 16));
    }

    #[test]
    fn plays_the_channels_of_a_file_only_where_the_device_has_them() {
        let ranges = [2, 6].map(|channels| Range { channels, min: 48000, max: 48000, format: SampleFormat::I32 });
        let picked = |ranges: &[Range], channels, surround| pick(ranges, 48000, 48000, channels, 24, false, surround).unwrap().1;
        assert_eq!(picked(&ranges, 6, true), 6);
        assert_eq!(picked(&ranges, 6, false), 2);
        assert_eq!(picked(&ranges, 8, true), 2);
        assert_eq!(picked(&ranges[..1], 6, true), 2);
    }

    #[test]
    fn opens_again_after_a_surround_track_for_one_with_fewer_channels() {
        let mut sink = sink_playing((48000, 6, SampleFormat::F32), false, false);
        assert_eq!(sink.follow(48000, 6, 24).unwrap(), (48000, 6));
        assert_eq!(sink.follow(48000, 2, 24).unwrap(), (48000, 2));
        sink.output = None;
    }

    #[test]
    fn puts_the_back_pair_before_the_centre_for_alsa() {
        let mut frames = [0.0, 1.0, 2.0, 3.0, 4.0, 5.0, 6.0, 7.0];
        to_alsa_order(&mut frames[..6], 6);
        assert_eq!(frames, [0.0, 1.0, 4.0, 5.0, 2.0, 3.0, 6.0, 7.0]);
    }

    #[test]
    fn holds_the_exclusive_entries_and_the_hw_devices() {
        assert!(is_held(Some("exclusive:wasapi:x")) && is_held(Some("alsa:hw:CARD=3,DEV=0")));
        assert!(!is_held(None) && !is_held(Some("alsa:default")) && !is_held(Some("alsa:plughw:CARD=3,DEV=0")));
    }

    #[test]
    fn takes_16_bits_only_for_a_16_bit_file() {
        let formats = [SampleFormat::I16, SampleFormat::I32];
        assert_eq!(pick_format(&formats, 24, false), Some(SampleFormat::I32));
        assert_eq!(pick_format(&formats[..1], 24, false), None);
        assert_eq!(pick_format(&formats[..1], 16, false), Some(SampleFormat::I16));
        assert_eq!(pick_format(&formats[..1], 24, true), None);
    }

    #[test]
    fn matches_the_depth_of_the_track_on_a_held_device() {
        use SampleFormat::{F32, I16, I24, I32};
        let all = [F32, I32, I24, I16];
        let held = |bits| pick_format(&all, bits, true);
        assert_eq!((held(16), held(20), held(24), held(32)), (Some(I16), Some(I24), Some(I24), Some(I32)));
        assert_eq!(pick_format(&[F32, I32], 16, true), Some(I32));
        assert_eq!(pick_format(&all, 16, false), Some(F32));
    }

    #[test]
    fn hands_the_samples_of_a_track_unchanged_to_a_format_of_its_depth() {
        fn filled<T: SizedSample + FromSample<f64>>(samples: &[f64]) -> Vec<T> {
            let (chunks, queued) = sync_channel(1);
            // no fade, as a fade is one frame
            let mut queue = Queue::new(queued, Arc::default(), 200, 1);
            chunks.send((0, samples.to_vec())).unwrap();
            let mut data = vec![T::from_sample(0.0); samples.len()];
            queue.fill(&mut data);
            data
        }
        let short = [i16::MIN, -1, 0, 1, i16::MAX];
        assert_eq!(filled::<i16>(&short.map(|value| f64::from(value) / 32768.0)), short);
        let long = [-8_388_608, -1, 0, 1, 8_388_607];
        let samples = long.map(|value| f64::from(value) / 8_388_608.0);
        assert_eq!(filled::<cpal::I24>(&samples).iter().map(|sample| sample.inner()).collect::<Vec<_>>(), long);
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
    fn remembers_what_a_device_took_for_when_it_is_busy() {
        let seen = RefCell::default();
        let range = Range { channels: 2, min: 44100, max: 44100, format: SampleFormat::I16 };
        let busy = || Err(failed("busy"));
        assert!(remembered(busy(), &seen).is_err());
        assert_eq!(remembered(Ok(vec![range]), &seen).map(|ranges| ranges.len()).ok(), Some(1));
        assert_eq!(remembered(busy(), &seen).map(|ranges| ranges.len()).ok(), Some(1));
        assert_eq!(remembered(Ok(Vec::new()), &seen).map(|ranges| ranges.len()).ok(), Some(1));
    }

    #[test]
    fn keeps_the_rate_of_the_file_where_the_device_has_it() {
        let ranges = [44100, 48000].map(|rate| Range { channels: 2, min: rate, max: rate, format: SampleFormat::I32 });
        let picked = |rate, channels| pick(&ranges, 48000, rate, channels, 24, false, false).map(|(rate, channels, _)| (rate, channels)).ok();
        assert_eq!(picked(44100, 2), Some((44100, 2)));
        assert_eq!(picked(96000, 6), Some((48000, 2)));
        assert_eq!(picked(22050, 1), Some((48000, 2)));
        assert_eq!(pick(&ranges[..1], 48000, 96000, 2, 24, false, false).map(|(rate, ..)| rate).ok(), Some(44100));
        assert!(pick(&[], 48000, 44100, 2, 16, false, false).is_err());
    }

    #[test]
    fn lists_the_exclusive_entry_after_each_device() {
        let devices = || ["a", "b"].map(|id| DeviceInfo { id: id.into(), label: id.to_uppercase() }).into_iter();
        let ids = |exclusive| entries(devices(), exclusive).into_iter().map(|device| (device.id, device.label)).collect::<Vec<_>>();
        let pair = |id: &str, label: &str| (id.to_string(), label.to_string());
        assert_eq!(ids(false), [pair("a", "A"), pair("b", "B")]);
        assert_eq!(ids(true), [pair("a", "A"), pair("exclusive:a", "A"), pair("b", "B"), pair("exclusive:b", "B")]);
    }

    #[test]
    fn gives_up_on_a_stream_that_takes_nothing_and_opens_another_for_the_next_play() {
        let mut sink = sink_playing((48000, 2, SampleFormat::F32), false, false);
        let (chunks, _queued) = sync_channel(1);
        sink.output.as_mut().unwrap().chunks = chunks;
        sink.write(vec![0.0; 2]).unwrap();
        let started = std::time::Instant::now();
        assert!(sink.write(vec![0.0; 2]).is_err());
        assert!(started.elapsed() >= STALLED);
        // not a lost device, so the host hears of it as a failed playback
        assert!(!sink.lost() && sink.stale());
        sink.open(48000, 2, 24).unwrap();
        assert!(!sink.stale());
        sink.output = None;
    }

    #[test]
    fn drops_what_was_queued_before_a_discard() {
        let (chunks, queued) = sync_channel(QUEUED_CHUNKS);
        let generation = Arc::<AtomicU64>::default();
        // a fade of one frame
        let mut queue = Queue::new(queued, generation.clone(), 200, 1);
        let mut data = [1.0_f32; 2];
        chunks.send((0, vec![0.5, 0.5, 0.5, 0.5])).unwrap();
        queue.fill(&mut data);
        assert_eq!(data, [0.5, 0.5]);
        generation.fetch_add(1, Ordering::AcqRel);
        chunks.send((1, vec![0.25])).unwrap();
        queue.fill(&mut data);
        // the frame of the old sound that fades out, then the new one that fades in
        assert_eq!(data, [0.0, 0.25]);
    }

    #[test]
    fn fades_around_an_underrun_and_says_it_once() {
        let (chunks, queued) = sync_channel(QUEUED_CHUNKS);
        // a fade of four frames
        let mut queue = Queue::new(queued, Arc::default(), 800, 1);
        let mut data = [0.0_f32; 12];
        queue.fill(&mut data);
        assert!(!queue.dry.load(Ordering::Acquire), "nothing has played yet");
        chunks.send((0, vec![1.0; 8])).unwrap();
        queue.fill(&mut data);
        assert!(queue.dry.swap(false, Ordering::AcqRel));
        chunks.send((0, vec![1.0; 8])).unwrap();
        let mut back = [0.0_f32; 8];
        queue.fill(&mut back);
        assert_eq!(back, [0.25, 0.5, 0.75, 1.0, 1.0, 0.75, 0.5, 0.25]);
        queue.fill(&mut data);
        assert_eq!(data, [0.0; 12]);
    }

    #[test]
    fn fades_out_for_a_pause_and_keeps_the_rest_to_fade_in() {
        let (chunks, queued) = sync_channel(QUEUED_CHUNKS);
        // a fade of four frames
        let mut queue = Queue::new(queued, Arc::default(), 800, 2);
        let mut data = [0.0_f32; 4];
        chunks.send((0, vec![1.0; 64])).unwrap();
        queue.fill(&mut data);
        assert_eq!(data, [1.0; 4]);
        queue.muted.store(true, Ordering::Release);
        let mut out = [0.0_f32; 12];
        queue.fill(&mut out);
        assert_eq!(out, [0.75, 0.75, 0.5, 0.5, 0.25, 0.25, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0]);
        let held = queue.pending.len();
        queue.fill(&mut out);
        assert_eq!((out, queue.pending.len()), ([0.0; 12], held));
        queue.muted.store(false, Ordering::Release);
        queue.fill(&mut data);
        assert_eq!(data, [0.25, 0.25, 0.5, 0.5]);
    }
}
