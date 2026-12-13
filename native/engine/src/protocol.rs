//! The lines on stdin and stdout, one JSON object each; the shapes are the same as `shared/schemas/engine.ts`.
use serde::{Deserialize, Serialize};

#[derive(Debug, Deserialize, PartialEq)]
#[serde(tag = "cmd", rename_all = "camelCase")]
pub enum Command {
    Load { path: String },
    Play,
    Pause,
    Stop,
    Seek { seconds: f64 },
    Volume { value: f64 },
    Quit,
}

#[derive(Debug, Serialize, PartialEq)]
#[serde(tag = "event", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum Event {
    Ready,
    Loaded { path: String, duration: f64, sample_rate: u32, channels: u16, bits_per_sample: u16, float: bool },
    Position { seconds: f64 },
    Ended,
    Error { message: String },
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_commands() {
        assert_eq!(serde_json::from_str::<Command>(r#"{"cmd":"seek","seconds":1.5}"#).unwrap(), Command::Seek { seconds: 1.5 });
        assert_eq!(serde_json::from_str::<Command>(r#"{"cmd":"play"}"#).unwrap(), Command::Play);
        assert!(serde_json::from_str::<Command>(r#"{"cmd":"explode"}"#).is_err());
    }

    #[test]
    fn writes_events_in_camel_case() {
        let loaded = Event::Loaded { path: "a.wav".into(), duration: 1.0, sample_rate: 44100, channels: 2, bits_per_sample: 24, float: false };
        assert_eq!(
            serde_json::to_string(&loaded).unwrap(),
            r#"{"event":"loaded","path":"a.wav","duration":1.0,"sampleRate":44100,"channels":2,"bitsPerSample":24,"float":false}"#
        );
        assert_eq!(serde_json::to_string(&Event::Ended).unwrap(), r#"{"event":"ended"}"#);
    }
}
