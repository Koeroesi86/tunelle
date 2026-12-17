//! Exclusive output on macOS: the stream of cpal on a device that CoreAudio gives to this process alone ("hog mode").
//! The system also lets go of it when the process ends. The device runs at the depth of the track. See docs/app/native-engine-device.md.
use crate::device::{failed, Backend, Format, Lost, Playing, Queue, Shared};
use crate::physical::{choose, Physical};
use crate::protocol::{DeviceFormat, Event};
use cpal::SampleFormat;
use objc2_core_audio::{
    kAudioDevicePropertyHogMode, kAudioDevicePropertyStreams, kAudioHardwarePropertyTranslateUIDToDevice, kAudioObjectPropertyElementMain,
    kAudioObjectPropertyScopeGlobal, kAudioObjectPropertyScopeOutput, kAudioObjectSystemObject, kAudioStreamPropertyAvailablePhysicalFormats,
    kAudioStreamPropertyPhysicalFormat, AudioObjectGetPropertyData, AudioObjectGetPropertyDataSize, AudioObjectID, AudioObjectPropertyAddress,
    AudioObjectSetPropertyData, AudioStreamRangedDescription,
};
use objc2_core_audio_types::{kAudioFormatFlagIsFloat, kAudioFormatFlagIsNonMixable, kAudioFormatLinearPCM, AudioStreamBasicDescription};
use objc2_core_foundation::CFString;
use std::cell::Cell;
use std::ffi::c_void;
use std::io;
use std::mem::size_of;
use std::ptr::{null, NonNull};
use std::time::{Duration, Instant};

/// The owner that CoreAudio reports for a device no process holds
const NOBODY: i32 = -1;

fn address(selector: u32) -> AudioObjectPropertyAddress {
    AudioObjectPropertyAddress { mSelector: selector, mScope: kAudioObjectPropertyScopeGlobal, mElement: kAudioObjectPropertyElementMain }
}

fn checked(status: i32) -> io::Result<()> {
    if status == 0 {
        return Ok(());
    }
    Err(failed(format!("CoreAudio error {status}")))
}

/// The object id of the device with this UID, which is the part of the id of cpal behind its host
fn device_of(uid: &str) -> io::Result<AudioObjectID> {
    let uid = CFString::from_str(uid);
    let uid: *const CFString = &*uid;
    let mut property = address(kAudioHardwarePropertyTranslateUIDToDevice);
    let mut device: AudioObjectID = 0;
    let mut size = size_of::<AudioObjectID>() as u32;
    // SAFETY: the qualifier is a CFStringRef and the answer an AudioObjectID, both of the sizes that are passed
    let status = unsafe {
        AudioObjectGetPropertyData(
            kAudioObjectSystemObject as AudioObjectID,
            NonNull::from(&mut property),
            size_of::<*const CFString>() as u32,
            (&uid as *const *const CFString).cast::<c_void>(),
            NonNull::from(&mut size),
            NonNull::from(&mut device).cast(),
        )
    };
    checked(status)?;
    if device == 0 {
        return Err(failed("no such output device"));
    }
    Ok(device)
}

/// How long a device is given to take a physical format
const SETTLE: Duration = Duration::from_secs(2);

/// A property that is a list of `T`
fn list<T: Copy>(object: AudioObjectID, selector: u32, scope: u32) -> io::Result<Vec<T>> {
    let mut property = AudioObjectPropertyAddress { mScope: scope, ..address(selector) };
    let mut size = 0u32;
    // SAFETY: only the size is written
    checked(unsafe { AudioObjectGetPropertyDataSize(object, NonNull::from(&mut property), 0, null(), NonNull::from(&mut size)) })?;
    let mut items: Vec<T> = Vec::with_capacity(size as usize / size_of::<T>());
    let Some(data) = NonNull::new(items.as_mut_ptr()) else { return Ok(items) };
    size = (items.capacity() * size_of::<T>()) as u32;
    // SAFETY: the buffer holds `size` bytes, and CoreAudio says in `size` how many it wrote, which are whole items
    unsafe {
        checked(AudioObjectGetPropertyData(object, NonNull::from(&mut property), 0, null(), NonNull::from(&mut size), data.cast()))?;
        items.set_len(size as usize / size_of::<T>());
    }
    Ok(items)
}

/// The depth of a linear PCM format, as `pick_format` knows it
fn depth_of(format: &AudioStreamBasicDescription) -> Option<SampleFormat> {
    if format.mFormatID != kAudioFormatLinearPCM || format.mFormatFlags & kAudioFormatFlagIsNonMixable != 0 {
        return None;
    }
    match (format.mFormatFlags & kAudioFormatFlagIsFloat != 0, format.mBitsPerChannel) {
        (true, 32) => Some(SampleFormat::F32),
        (false, 32) => Some(SampleFormat::I32),
        (false, 24) => Some(SampleFormat::I24),
        (false, 16) => Some(SampleFormat::I16),
        _ => None,
    }
}

fn described(format: &AudioStreamBasicDescription) -> DeviceFormat {
    DeviceFormat {
        sample_rate: format.mSampleRate,
        format_id: format.mFormatID,
        format_flags: format.mFormatFlags,
        bytes_per_packet: format.mBytesPerPacket,
        frames_per_packet: format.mFramesPerPacket,
        bytes_per_frame: format.mBytesPerFrame,
        channels: format.mChannelsPerFrame,
        bits: format.mBitsPerChannel,
    }
}

fn from_described(format: &DeviceFormat) -> AudioStreamBasicDescription {
    AudioStreamBasicDescription {
        mSampleRate: format.sample_rate,
        mFormatID: format.format_id,
        mFormatFlags: format.format_flags,
        mBytesPerPacket: format.bytes_per_packet,
        mFramesPerPacket: format.frames_per_packet,
        mBytesPerFrame: format.bytes_per_frame,
        mChannelsPerFrame: format.channels,
        mBitsPerChannel: format.bits,
        mReserved: 0,
    }
}

/// Writes a format that the host kept back to a device, for an engine that ended without doing it. See docs/app/native-engine-device.md
pub fn restore_format(uid: &str, format: &DeviceFormat) -> io::Result<()> {
    Hardware::of(device_of(uid)?)?.set(from_described(format))
}

/// The first output stream of a device, whose physical format is what the hardware runs at
#[derive(Clone, Copy)]
struct Hardware(AudioObjectID);

impl Hardware {
    fn of(device: AudioObjectID) -> io::Result<Self> {
        let streams: Vec<AudioObjectID> = list(device, kAudioDevicePropertyStreams, kAudioObjectPropertyScopeOutput)?;
        streams.first().copied().map(Hardware).ok_or_else(|| failed("the device has no output stream"))
    }

    fn current(&self) -> io::Result<AudioStreamBasicDescription> {
        let formats = list(self.0, kAudioStreamPropertyPhysicalFormat, kAudioObjectPropertyScopeGlobal)?;
        formats.first().copied().ok_or_else(|| failed("the device has no format"))
    }

    fn set(&self, mut format: AudioStreamBasicDescription) -> io::Result<()> {
        let mut property = address(kAudioStreamPropertyPhysicalFormat);
        let size = size_of::<AudioStreamBasicDescription>() as u32;
        // SAFETY: the property is a stream description, which is what is passed with its size
        checked(unsafe { AudioObjectSetPropertyData(self.0, NonNull::from(&mut property), 0, null(), size, NonNull::from(&mut format).cast()) })
    }

    /// The format to set for a track of `bits` bits, with the channels the stream has now
    fn matching(&self, rate: u32, bits: u16) -> io::Result<(AudioStreamBasicDescription, SampleFormat)> {
        let channels = self.current()?.mChannelsPerFrame;
        let ranged: Vec<AudioStreamRangedDescription> =
            list(self.0, kAudioStreamPropertyAvailablePhysicalFormats, kAudioObjectPropertyScopeGlobal)?;
        let available: Vec<(AudioStreamBasicDescription, Physical)> = ranged
            .iter()
            .filter_map(|one| {
                let (min, max) = (one.mSampleRateRange.mMinimum, one.mSampleRateRange.mMaximum);
                depth_of(&one.mFormat).map(|format| (one.mFormat, Physical { format, channels: one.mFormat.mChannelsPerFrame, min, max }))
            })
            .collect();
        let physical: Vec<Physical> = available.iter().map(|(_, physical)| *physical).collect();
        let index = choose(&physical, rate, channels, bits).ok_or_else(|| failed(format!("the device does not play a {bits} bit file")))?;
        let (mut format, physical) = available[index];
        format.mSampleRate = f64::from(rate);
        Ok((format, physical.format))
    }

    /// Sets the format and waits until the device reports its depth, which it does after the call returns
    fn switch(&self, format: AudioStreamBasicDescription) -> io::Result<()> {
        self.set(format)?;
        let asked = Instant::now();
        while depth_of(&self.current()?) != depth_of(&format) {
            if asked.elapsed() > SETTLE {
                return Err(failed("the device did not take the bit depth of the file"));
            }
            std::thread::sleep(Duration::from_millis(10));
        }
        Ok(())
    }
}

/// The hold on one device
#[derive(Clone, Copy)]
struct Hog(AudioObjectID);

impl Hog {
    /// The process that holds the device
    fn owner(&self) -> io::Result<i32> {
        let mut property = address(kAudioDevicePropertyHogMode);
        let mut owner = NOBODY;
        let mut size = size_of::<i32>() as u32;
        // SAFETY: the property is a pid_t, which is what is passed with its size
        let status = unsafe {
            AudioObjectGetPropertyData(self.0, NonNull::from(&mut property), 0, null(), NonNull::from(&mut size), NonNull::from(&mut owner).cast())
        };
        checked(status).map(|()| owner)
    }

    fn set(&self, mut owner: i32) -> io::Result<()> {
        let mut property = address(kAudioDevicePropertyHogMode);
        let size = size_of::<i32>() as u32;
        // SAFETY: the property is a pid_t, which is what is passed with its size
        let status = unsafe {
            AudioObjectSetPropertyData(self.0, NonNull::from(&mut property), 0, null(), size, NonNull::from(&mut owner).cast())
        };
        checked(status)
    }

    /// Writing the property toggles it, so it is only written when the device is free
    fn take(&self) -> io::Result<()> {
        let own = std::process::id() as i32;
        if self.owner()? == NOBODY {
            self.set(own)?;
        }
        if self.owner()? != own {
            return Err(failed("the device is in use by another application"));
        }
        Ok(())
    }

    fn release(self) {
        if self.owner().is_ok_and(|owner| owner == std::process::id() as i32) {
            self.set(NOBODY).unwrap_or_else(|problem| eprintln!("cannot release the device: {problem}"));
        }
    }
}

/// A device that is held from its first stream until this is dropped, which gives it back its format
pub struct Hogged {
    shared: Shared,
    uid: String,
    hog: Hog,
    hardware: Hardware,
    /// The physical format before the first stream, which changes it
    original: Cell<Option<AudioStreamBasicDescription>>,
    /// Of the track that `format` was asked for last, which `start` follows
    bits: Cell<u16>,
}

impl Hogged {
    pub fn new(shared: Shared, id: &str) -> io::Result<Self> {
        let uid = id.split_once(':').map_or(id, |(_, uid)| uid);
        let device = device_of(uid)?;
        Ok(Hogged { shared, uid: uid.to_string(), hog: Hog(device), hardware: Hardware::of(device)?, original: Cell::new(None), bits: Cell::new(0) })
    }

    fn restore(&self) {
        let Some(original) = self.original.take() else { return };
        match self.hardware.set(original) {
            Ok(()) => crate::emit(&Event::DeviceRestored),
            Err(problem) => eprintln!("cannot restore the format of the device: {problem}"),
        }
    }

    /// cpal sets the rate, and a float format where the device has one, so the depth is set after it
    fn open(&self, format: Format, queue: Queue, lost: Lost) -> io::Result<Box<dyn Playing>> {
        let (rate, channels, _) = format;
        if self.original.get().is_none() {
            let current = self.hardware.current()?;
            self.original.set(Some(current));
            crate::emit(&Event::DeviceFormat { device: self.uid.clone(), format: described(&current) });
        }
        let hog = self.hog;
        let on_lost = move || {
            hog.release();
            lost.report();
        };
        let stream = self.shared.stream((rate, channels, SampleFormat::F32), queue, on_lost)?;
        let (physical, _) = self.hardware.matching(rate, self.bits.get())?;
        self.hardware.switch(physical)?;
        Ok(stream)
    }
}

impl Drop for Hogged {
    fn drop(&mut self) {
        self.restore();
        self.hog.release();
    }
}

impl Backend for Hogged {
    /// The sample format of the answer is the physical one of the device; the stream itself is float
    fn format(&self, rate: u32, channels: u16, bits: u16) -> io::Result<Format> {
        let (rate, channels, _) = self.shared.format(rate, channels, bits)?;
        let (_, physical) = self.hardware.matching(rate, bits)?;
        self.bits.set(bits);
        Ok((rate, channels, physical))
    }

    fn start(&self, format: Format, queue: Queue, lost: Lost) -> io::Result<Box<dyn Playing>> {
        self.hog.take()?;
        self.open(format, queue, lost).inspect_err(|_| {
            self.restore();
            self.hog.release();
        })
    }
}
