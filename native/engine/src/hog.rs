//! Exclusive output on macOS: the stream of cpal on a device that CoreAudio gives to this process alone ("hog mode").
//! The system also lets go of it when the process ends. See docs/app/native-engine-device.md.
use crate::device::{failed, Backend, Format, Lost, Playing, Queue, Shared};
use objc2_core_audio::{
    kAudioDevicePropertyHogMode, kAudioHardwarePropertyTranslateUIDToDevice, kAudioObjectPropertyElementMain, kAudioObjectPropertyScopeGlobal,
    kAudioObjectSystemObject, AudioObjectGetPropertyData, AudioObjectID, AudioObjectPropertyAddress, AudioObjectSetPropertyData,
};
use objc2_core_foundation::CFString;
use std::ffi::c_void;
use std::io;
use std::mem::size_of;
use std::ptr::{null, NonNull};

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

/// A device that is held from its first stream until this is dropped
pub struct Hogged {
    shared: Shared,
    hog: Hog,
}

impl Hogged {
    pub fn new(shared: Shared, id: &str) -> io::Result<Self> {
        let uid = id.split_once(':').map_or(id, |(_, uid)| uid);
        Ok(Hogged { shared, hog: Hog(device_of(uid)?) })
    }
}

impl Drop for Hogged {
    fn drop(&mut self) {
        self.hog.release();
    }
}

impl Backend for Hogged {
    fn format(&self, rate: u32, channels: u16, bits: u16) -> io::Result<Format> {
        self.shared.format(rate, channels, bits)
    }

    /// cpal sets the rate of the device when it builds the stream, so that happens while the device is held
    fn start(&self, format: Format, queue: Queue, lost: Lost) -> io::Result<Box<dyn Playing>> {
        self.hog.take()?;
        let hog = self.hog;
        let on_lost = move || {
            hog.release();
            lost.report();
        };
        self.shared.stream(format, queue, on_lost).inspect_err(|_| self.hog.release())
    }
}
