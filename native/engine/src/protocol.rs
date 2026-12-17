//! The lines on stdin and stdout, one JSON object each; the shapes are the same as `shared/schemas/engine.ts`.
use crate::effects::Band;
use serde::{Deserialize, Serialize};

/// An output device: `id` is what `device` takes, `label` what the listener reads
#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct DeviceInfo {
    pub id: String,
    pub label: String,
}

/// The physical format of a device as the system describes it, for the host to give back if the engine dies before it does
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct DeviceFormat {
    pub sample_rate: f64,
    pub format_id: u32,
    pub format_flags: u32,
    pub bytes_per_packet: u32,
    pub frames_per_packet: u32,
    pub bytes_per_frame: u32,
    pub channels: u32,
    pub bits: u32,
}

/// The normalization factor that takes over with a queued track
#[derive(Debug, Clone, Copy, Deserialize, PartialEq)]
pub struct Next {
    pub gain: f64,
}

#[derive(Debug, Deserialize, PartialEq)]
#[serde(tag = "cmd", rename_all = "camelCase")]
pub enum Command {
    /// With an `id` the engine does not open `path`: it asks the host for the bytes (`Need`), of no set `size` for a live stream
    Load {
        path: String,
        id: Option<u64>,
        size: Option<u64>,
        /// The bit depth of the track, which its WAV can be wider than
        depth: Option<u16>,
        /// Queued: it takes over when the current track ends
        next: Option<Next>,
    },
    /// Forgets the queued track
    Unqueue,
    /// Followed on stdin by `length` raw bytes, the answer to a `Need`
    Data {
        id: u64,
        offset: u64,
        length: usize,
        #[serde(skip)]
        bytes: Vec<u8>,
    },
    Play,
    Pause,
    Stop,
    Seek { seconds: f64 },
    Volume { value: f64 },
    /// The factor of the normalization of the track
    Gain { value: f64 },
    Equalizer { bands: Vec<Band> },
    /// Asks for the `spectrum` event
    Spectrum,
    /// Asks for the `devices` event
    Devices,
    /// Plays on this device from now on, without an `id` on the default one
    Device { id: Option<String> },
    /// Asks the sound server to run the hardware at the rate of the file, on Linux
    MatchRate { on: bool },
    Quit,
}

#[derive(Debug, Serialize, PartialEq)]
#[serde(tag = "event", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum Event {
    Ready,
    Loaded {
        path: String,
        #[serde(skip_serializing_if = "Option::is_none")]
        duration: Option<f64>,
        sample_rate: u32,
        channels: u16,
        bits_per_sample: u16,
        float: bool,
    },
    Need { id: u64, offset: u64, bytes: usize },
    Position { seconds: f64 },
    Ended,
    /// The queued track took over; its `loaded` follows
    Advanced { path: String },
    Error { message: String },
    /// The output or the reading failed while it was to play, so playing stopped
    PlaybackFailed { message: String },
    Devices { devices: Vec<DeviceInfo> },
    Spectrum { bins: Vec<u8> },
    /// The device that was played on is gone; playing stops until `play`, after a `device` where it does not come back
    #[cfg_attr(not(feature = "device"), allow(dead_code))]
    DeviceLost,
    /// The device was changed: this is its format from before, which `--restore-format` writes back if the engine ends without `DeviceRestored`
    #[cfg_attr(not(target_os = "macos"), allow(dead_code))]
    DeviceFormat { device: String, format: DeviceFormat },
    /// The device has its format from before again
    #[cfg_attr(not(target_os = "macos"), allow(dead_code))]
    DeviceRestored,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_commands() {
        assert_eq!(serde_json::from_str::<Command>(r#"{"cmd":"seek","seconds":1.5}"#).unwrap(), Command::Seek { seconds: 1.5 });
        assert_eq!(serde_json::from_str::<Command>(r#"{"cmd":"play"}"#).unwrap(), Command::Play);
        assert!(serde_json::from_str::<Command>(r#"{"cmd":"explode"}"#).is_err());
        assert_eq!(serde_json::from_str::<Command>(r#"{"cmd":"device"}"#).unwrap(), Command::Device { id: None });
        assert_eq!(serde_json::from_str::<Command>(r#"{"cmd":"matchRate","on":true}"#).unwrap(), Command::MatchRate { on: true });
    }

    #[test]
    fn writes_events_in_camel_case() {
        let loaded = Event::Loaded { path: "a.wav".into(), duration: Some(1.0), sample_rate: 44100, channels: 2, bits_per_sample: 24, float: false };
        assert_eq!(
            serde_json::to_string(&loaded).unwrap(),
            r#"{"event":"loaded","path":"a.wav","duration":1.0,"sampleRate":44100,"channels":2,"bitsPerSample":24,"float":false}"#
        );
        assert_eq!(serde_json::to_string(&Event::Ended).unwrap(), r#"{"event":"ended"}"#);
        assert_eq!(serde_json::to_string(&Event::DeviceLost).unwrap(), r#"{"event":"deviceLost"}"#);
        assert_eq!(serde_json::to_string(&Event::DeviceRestored).unwrap(), r#"{"event":"deviceRestored"}"#);
        let format = DeviceFormat { sample_rate: 44100.0, format_id: 1, format_flags: 12, bytes_per_packet: 6, frames_per_packet: 1, bytes_per_frame: 6, channels: 2, bits: 24 };
        assert_eq!(
            serde_json::to_string(&Event::DeviceFormat { device: "uid".into(), format }).unwrap(),
            r#"{"event":"deviceFormat","device":"uid","format":{"sampleRate":44100.0,"formatId":1,"formatFlags":12,"bytesPerPacket":6,"framesPerPacket":1,"bytesPerFrame":6,"channels":2,"bits":24}}"#
        );
        assert_eq!(serde_json::from_str::<DeviceFormat>(&serde_json::to_string(&format).unwrap()).unwrap(), format);
        let failed = Event::PlaybackFailed { message: "busy".into() };
        assert_eq!(serde_json::to_string(&failed).unwrap(), r#"{"event":"playbackFailed","message":"busy"}"#);
    }
}
