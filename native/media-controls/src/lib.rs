//! The media controls of macOS and Windows for the app. See docs/app/native-media-controls.md

#[cfg(any(target_os = "macos", target_os = "windows"))]
mod addon;

#[cfg(any(target_os = "windows", test))]
mod file_url;

#[cfg(target_os = "windows")]
mod smtc;

#[cfg(target_os = "macos")]
mod now_playing;
