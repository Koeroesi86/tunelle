//! Exclusive output on Windows: WASAPI in exclusive mode, event driven, with a thread of its own that owns the stream.
//! cpal only has the shared mode. See docs/app/native-engine-device.md.
use crate::device::{failed, pick, Backend, Format, Lost, Playing, Queue, Range};
use crate::wave::{aligned_period, rates, Wave};
use std::io;
use std::sync::mpsc::{channel, sync_channel, Receiver, Sender, SyncSender, TryRecvError};
use std::thread::JoinHandle;
use windows::core::{w, Error, Result, HSTRING, PCWSTR};
use windows::Win32::Foundation::{CloseHandle, HANDLE, WAIT_OBJECT_0};
use windows::Win32::Media::Audio::{WAVE_FORMAT_PCM,
    IAudioClient, IAudioRenderClient, IMMDeviceEnumerator, MMDeviceEnumerator, AUDCLNT_E_BUFFER_SIZE_NOT_ALIGNED, AUDCLNT_E_DEVICE_INVALIDATED,
    AUDCLNT_E_DEVICE_IN_USE, AUDCLNT_E_EXCLUSIVE_MODE_NOT_ALLOWED, AUDCLNT_SHAREMODE_EXCLUSIVE, AUDCLNT_STREAMFLAGS_EVENTCALLBACK,
    WAVEFORMATEX, WAVEFORMATEXTENSIBLE, WAVEFORMATEXTENSIBLE_0,
};
use windows::Win32::Media::KernelStreaming::{KSDATAFORMAT_SUBTYPE_PCM, WAVE_FORMAT_EXTENSIBLE};
use windows::Win32::Media::Multimedia::KSDATAFORMAT_SUBTYPE_IEEE_FLOAT;
use windows::Win32::System::Com::{CoCreateInstance, CoInitializeEx, CoTaskMemFree, CoUninitialize, CLSCTX_ALL, COINIT_MULTITHREADED};
use windows::Win32::System::Threading::{AvSetMmThreadCharacteristicsW, CreateEventW, ResetEvent, WaitForSingleObject};

/// How long an event of the device is waited for before it is asked whether it is still there, in milliseconds
const SILENT: u32 = 200;

fn readable(problem: Error) -> io::Error {
    match problem.code() {
        AUDCLNT_E_DEVICE_IN_USE => failed("the device is in use by another application"),
        AUDCLNT_E_EXCLUSIVE_MODE_NOT_ALLOWED => failed("exclusive use of the device is turned off in the Windows sound settings"),
        _ => failed(problem),
    }
}

/// COM on the current thread; declared before the objects of it, so that it is dropped after them
struct Com(bool);

impl Com {
    fn new() -> Com {
        // SAFETY: no arguments to keep alive. A thread that has COM in the other mode already keeps it, and is not uninitialized
        Com(unsafe { CoInitializeEx(None, COINIT_MULTITHREADED) }.is_ok())
    }
}

impl Drop for Com {
    fn drop(&mut self) {
        if self.0 {
            // SAFETY: pairs the successful `CoInitializeEx` of `new`
            unsafe { CoUninitialize() };
        }
    }
}

fn activate(id: &str) -> Result<IAudioClient> {
    let id = HSTRING::from(id);
    // SAFETY: COM is initialized by the caller, and `id` lives over the call that reads it
    unsafe {
        let enumerator: IMMDeviceEnumerator = CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL)?;
        enumerator.GetDevice(PCWSTR(id.as_ptr()))?.Activate(CLSCTX_ALL, None)
    }
}

/// The rate the system mixes at
fn mix_rate(client: &IAudioClient) -> Result<u32> {
    // SAFETY: the format is allocated by COM, read once and freed
    unsafe {
        let format = client.GetMixFormat()?;
        let rate = (*format).nSamplesPerSec;
        CoTaskMemFree(Some(format.cast()));
        Ok(rate)
    }
}

fn description(wave: Wave, rate: u32, channels: u16) -> WAVEFORMATEXTENSIBLE {
    let block = channels * wave.container_bytes();
    WAVEFORMATEXTENSIBLE {
        Format: WAVEFORMATEX {
            wFormatTag: WAVE_FORMAT_EXTENSIBLE as u16,
            nChannels: channels,
            nSamplesPerSec: rate,
            nAvgBytesPerSec: rate * u32::from(block),
            nBlockAlign: block,
            wBitsPerSample: wave.container_bytes() * 8,
            cbSize: (size_of::<WAVEFORMATEXTENSIBLE>() - size_of::<WAVEFORMATEX>()) as u16,
        },
        Samples: WAVEFORMATEXTENSIBLE_0 { wValidBitsPerSample: wave.valid_bits() },
        // the speakers of one channel (front centre), quad, 5.1 and 7.1, else front left and right
        dwChannelMask: match channels {
            1 => 0x4,
            4 => 0x33,
            6 => 0x3F,
            8 => 0x63F,
            _ => 0x3,
        },
        SubFormat: if wave == Wave::F32 { KSDATAFORMAT_SUBTYPE_IEEE_FLOAT } else { KSDATAFORMAT_SUBTYPE_PCM },
    }
}

/// The forms a format is asked in, preferred first: some drivers take 16 bit mono and stereo only as a plain `WAVEFORMATEX`,
/// which is the start of the extensible one, so it is passed on in the same way
fn forms(wave: Wave, rate: u32, channels: u16) -> impl Iterator<Item = WAVEFORMATEXTENSIBLE> {
    let extensible = description(wave, rate, channels);
    let mut plain = extensible;
    plain.Format.wFormatTag = WAVE_FORMAT_PCM as u16;
    plain.Format.cbSize = 0;
    [Some(extensible), (wave == Wave::I16 && channels <= 2).then_some(plain)].into_iter().flatten()
}

/// The first form that the device takes
fn accepted(client: &IAudioClient, wave: Wave, rate: u32, channels: u16) -> Result<Option<WAVEFORMATEXTENSIBLE>> {
    for format in forms(wave, rate, channels) {
        if takes(client, &format)? {
            return Ok(Some(format));
        }
    }
    Ok(None)
}

fn takes(client: &IAudioClient, format: &WAVEFORMATEXTENSIBLE) -> Result<bool> {
    // SAFETY: an extensible format starts with the plain one, and says its own size
    let answer = unsafe { client.IsFormatSupported(AUDCLNT_SHAREMODE_EXCLUSIVE, (format as *const WAVEFORMATEXTENSIBLE).cast(), None) };
    if answer == AUDCLNT_E_DEVICE_INVALIDATED || answer == AUDCLNT_E_EXCLUSIVE_MODE_NOT_ALLOWED {
        return Err(answer.into());
    }
    Ok(answer.0 == 0)
}

pub struct Exclusive {
    /// The endpoint id, without the host that cpal puts in front of it
    id: String,
}

impl Exclusive {
    pub fn new(id: &str) -> io::Result<Self> {
        let (_, id) = id.split_once(':').ok_or_else(|| failed("no such output device"))?;
        Ok(Exclusive { id: id.to_string() })
    }

    /// What the device takes in exclusive mode, as the ranges that `pick` chooses from
    fn ranges(&self, rate: u32, channels: u16) -> Result<(Vec<Range>, u32)> {
        let _com = Com::new();
        let client = activate(&self.id)?;
        let default_rate = mix_rate(&client)?;
        let mut ranges = Vec::new();
        let mut counts = vec![channels, channels.min(2), 2];
        counts.dedup();
        let asked = counts.iter().flat_map(|&channels| rates(rate, default_rate).into_iter().map(move |rate| (channels, rate)));
        for ((channels, rate), wave) in asked.flat_map(|asked| Wave::ALL.map(|wave| (asked, wave))) {
            if accepted(&client, wave, rate, channels)?.is_some() {
                ranges.push(Range { channels, min: rate, max: rate, format: wave.sample_format() });
            }
        }
        Ok((ranges, default_rate))
    }
}

impl Backend for Exclusive {
    fn format(&self, rate: u32, channels: u16, bits: u16) -> io::Result<Format> {
        let (ranges, default_rate) = self.ranges(rate, channels).map_err(readable)?;
        pick(&ranges, default_rate, rate, channels, bits, true, true)
    }

    fn start(&self, format: Format, queue: Queue, lost: Lost) -> io::Result<Box<dyn Playing>> {
        let (commands, received) = channel();
        let (ready, opened) = sync_channel(1);
        let id = self.id.clone();
        let thread = std::thread::spawn(move || run(&id, format, queue, lost, received, ready));
        let running = Running { commands: Some(commands), thread: Some(thread) };
        opened.recv().map_err(failed)??;
        Ok(Box::new(running))
    }
}

enum Command {
    Play,
    Pause,
}

/// The handle of a render thread, which lets the device go before the drop returns
struct Running {
    commands: Option<Sender<Command>>,
    thread: Option<JoinHandle<()>>,
}

impl Running {
    fn send(&self, command: Command) {
        // a thread that has ended has said `deviceLost`
        self.commands.as_ref().map(|commands| commands.send(command).ok());
    }
}

impl Playing for Running {
    fn play(&self) {
        self.send(Command::Play);
    }

    fn pause(&self) {
        self.send(Command::Pause);
    }
}

impl Drop for Running {
    fn drop(&mut self) {
        self.commands = None;
        if self.thread.take().is_some_and(|thread| thread.join().is_err()) {
            eprintln!("stream: the render thread panicked");
        }
    }
}

/// The event the device sets when it wants the next buffer
struct Signal(HANDLE);

impl Drop for Signal {
    fn drop(&mut self) {
        // SAFETY: the handle is the one that was created, and is closed once
        unsafe { CloseHandle(self.0) }.ok();
    }
}

/// An open exclusive stream; the fields are dropped in this order
struct Stream {
    render: IAudioRenderClient,
    client: IAudioClient,
    signal: Signal,
    wave: Wave,
    /// Of the whole buffer, which is what each event asks for
    frames: u32,
    samples: Vec<f64>,
    /// Whether a buffer was handed over, which the device wants before its first start
    primed: bool,
}

fn initialize(client: &IAudioClient, format: &WAVEFORMATEXTENSIBLE, period: i64) -> Result<()> {
    // SAFETY: an extensible format starts with the plain one, and lives over the call
    unsafe {
        let format = (format as *const WAVEFORMATEXTENSIBLE).cast();
        client.Initialize(AUDCLNT_SHAREMODE_EXCLUSIVE, AUDCLNT_STREAMFLAGS_EVENTCALLBACK, period, period, format, None)
    }
}

/// A client with a buffer of the default period, or of the aligned one where the device insists on that
fn client(id: &str, format: &WAVEFORMATEXTENSIBLE, rate: u32) -> Result<IAudioClient> {
    let client = activate(id)?;
    let mut period = 0;
    // SAFETY: the pointer is to a local of the type that is written
    unsafe { client.GetDevicePeriod(Some(&mut period), None)? };
    match initialize(&client, format, period) {
        Err(problem) if problem.code() == AUDCLNT_E_BUFFER_SIZE_NOT_ALIGNED => {
            // SAFETY: the client answers this after the failed `Initialize`
            let frames = unsafe { client.GetBufferSize()? };
            // a client takes one `Initialize`, so the next one needs a new client
            let client = activate(id)?;
            initialize(&client, format, aligned_period(frames, rate))?;
            Ok(client)
        }
        result => result.map(|()| client),
    }
}

impl Stream {
    fn open(id: &str, format: Format) -> Result<Stream> {
        let (rate, channels, sample_format) = format;
        let probe = activate(id)?;
        let mut waves = Wave::ALL.into_iter().filter(|wave| wave.sample_format() == sample_format);
        let (wave, description) = waves
            .find_map(|wave| accepted(&probe, wave, rate, channels).ok().flatten().map(|format| (wave, format)))
            .ok_or_else(|| Error::from(windows::Win32::Media::Audio::AUDCLNT_E_UNSUPPORTED_FORMAT))?;
        drop(probe);
        let client = client(id, &description, rate)?;
        // SAFETY: an auto-reset event without a name, which `Signal` closes after the client is released
        unsafe {
            let signal = Signal(CreateEventW(None, false, false, None)?);
            client.SetEventHandle(signal.0)?;
            let frames = client.GetBufferSize()?;
            let samples = vec![0.0; frames as usize * usize::from(channels)];
            Ok(Stream { render: client.GetService()?, client, signal, wave, frames, samples, primed: false })
        }
    }

    fn render(&mut self, queue: &mut Queue) -> Result<()> {
        queue.fill(&mut self.samples);
        // SAFETY: the buffer holds `frames` frames of the format of the stream, which is the length of the slice
        unsafe {
            let buffer = self.render.GetBuffer(self.frames)?;
            let length = self.samples.len() * usize::from(self.wave.container_bytes());
            self.wave.encode(&self.samples, std::slice::from_raw_parts_mut(buffer, length));
            self.render.ReleaseBuffer(self.frames, 0)
        }
    }

    fn start(&mut self, queue: &mut Queue) -> Result<()> {
        if !self.primed {
            self.render(queue)?;
            self.primed = true;
        }
        // SAFETY: calls on the objects of this thread. A signal from before a pause would ask for a buffer that is not free
        unsafe {
            ResetEvent(self.signal.0)?;
            self.client.Start()
        }
    }

    fn stop(&self) -> Result<()> {
        // SAFETY: a call on the client of this thread
        unsafe { self.client.Stop() }
    }

    /// Waits for the device to ask for a buffer and fills it
    fn next(&mut self, queue: &mut Queue) -> Result<()> {
        // SAFETY: the handle is open as long as `signal` is
        if unsafe { WaitForSingleObject(self.signal.0, SILENT) } == WAIT_OBJECT_0 {
            return self.render(queue);
        }
        // a removed device may set no more events, but this call fails on it
        // SAFETY: a call on the client of this thread
        unsafe { self.client.GetCurrentPadding() }.map(drop)
    }
}

/// The render thread: opens the stream, says how that went, and serves it until the handle is dropped or the device fails
fn run(id: &str, format: Format, mut queue: Queue, lost: Lost, commands: Receiver<Command>, ready: SyncSender<io::Result<()>>) {
    let _com = Com::new();
    let mut stream = match Stream::open(id, format) {
        Ok(stream) => stream,
        Err(problem) => {
            ready.send(Err(readable(problem))).ok();
            return;
        }
    };
    ready.send(Ok(())).ok();
    let mut task = 0;
    // SAFETY: a constant name and a pointer to a local. Without the priority the stream still plays
    unsafe { AvSetMmThreadCharacteristicsW(w!("Pro Audio"), &mut task) }.ok();
    let mut playing = false;
    loop {
        // nothing but a command can happen to a paused stream
        let command = if playing { commands.try_recv() } else { commands.recv().map_err(|_| TryRecvError::Disconnected) };
        let done = match command {
            Ok(Command::Play) if !playing => stream.start(&mut queue).map(|()| playing = true),
            Ok(Command::Pause) if playing => stream.stop().map(|()| playing = false),
            Ok(_) => Ok(()),
            Err(TryRecvError::Empty) => stream.next(&mut queue),
            Err(TryRecvError::Disconnected) => break,
        };
        if let Err(problem) = done {
            eprintln!("stream: {problem}");
            lost.report();
            break;
        }
    }
    stream.stop().ok();
}

#[cfg(test)]
mod tests {
    use super::*;

    // the fields of the format are packed, so they are copied out before they are compared
    fn shape(wave: Wave, rate: u32, channels: u16) -> (u16, u32, u16, u16, u16, u16, u32) {
        let format = description(wave, rate, channels);
        // SAFETY: the only member of the union that is read is the valid bits, which `description` sets
        let valid = unsafe { format.Samples.wValidBitsPerSample };
        let (tag, size) = (format.Format.wFormatTag, format.Format.cbSize);
        (tag, format.Format.nAvgBytesPerSec, format.Format.nBlockAlign, format.Format.wBitsPerSample, valid, size, format.dwChannelMask)
    }

    #[test]
    fn describes_a_24_bit_sample_in_a_container_of_its_own_width() {
        let (tag, bytes_per_second, block, container, valid, size, mask) = shape(Wave::I24, 96_000, 2);
        assert_eq!((tag, block, container, valid, mask), (WAVE_FORMAT_EXTENSIBLE as u16, 6, 24, 24, 0x3));
        assert_eq!(bytes_per_second, 96_000 * 6);
        assert_eq!(usize::from(size), size_of::<WAVEFORMATEXTENSIBLE>() - size_of::<WAVEFORMATEX>());
    }

    #[test]
    fn asks_for_16_bit_mono_and_stereo_as_a_plain_format_too() {
        let tags = |wave, channels| forms(wave, 44_100, channels).map(|format| (format.Format.wFormatTag, format.Format.cbSize)).map(|(tag, size)| (u32::from(tag), size)).collect::<Vec<_>>();
        let extensible = (WAVE_FORMAT_EXTENSIBLE, 22);
        assert_eq!(tags(Wave::I16, 2), [extensible, (WAVE_FORMAT_PCM, 0)]);
        assert_eq!(tags(Wave::I16, 1), [extensible, (WAVE_FORMAT_PCM, 0)]);
        assert_eq!(tags(Wave::I16, 6), [extensible]);
        assert_eq!(tags(Wave::I24, 2), [extensible]);
    }

    #[test]
    fn describes_24_valid_bits_in_a_container_of_32() {
        let (_, bytes_per_second, block, container, valid, _, _) = shape(Wave::I24In32, 44_100, 2);
        assert_eq!((block, container, valid), (8, 32, 24));
        assert_eq!(bytes_per_second, 44_100 * 8);
    }

    #[test]
    fn puts_one_channel_in_front_centre_and_two_in_front_left_and_right() {
        assert_eq!(shape(Wave::I16, 48_000, 1).6, 0x4);
        assert_eq!(shape(Wave::I16, 48_000, 2).6, 0x3);
        assert_eq!(shape(Wave::I16, 48_000, 1).2, 2);
    }

    #[test]
    fn names_the_speakers_of_quad_5_1_and_7_1() {
        assert_eq!([4, 6, 8].map(|channels| shape(Wave::I16, 48_000, channels).6), [0x33, 0x3F, 0x63F]);
    }

    #[test]
    fn names_float_as_float_and_the_rest_as_integer_samples() {
        let subformat = |wave| description(wave, 48_000, 2).SubFormat;
        assert_eq!(subformat(Wave::F32), KSDATAFORMAT_SUBTYPE_IEEE_FLOAT);
        assert!(Wave::ALL.into_iter().filter(|wave| *wave != Wave::F32).all(|wave| subformat(wave) == KSDATAFORMAT_SUBTYPE_PCM));
    }
}
