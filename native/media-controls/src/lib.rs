//! The media controls of macOS and Windows for the app, over souvlaki. See docs/app/native-media-controls.md
#![cfg(any(target_os = "macos", target_os = "windows"))]

use std::cell::RefCell;
use std::ffi::c_void;
use std::time::Duration;

use napi::bindgen_prelude::{Buffer, Function};
use napi::threadsafe_function::ThreadsafeFunctionCallMode;
use napi::{Error, Result};
use napi_derive::napi;
use souvlaki::{
    MediaControlEvent, MediaControls, MediaMetadata, MediaPlayback, MediaPosition, PlatformConfig,
};

#[napi(object)]
pub struct Event {
    pub name: String,
    /// In seconds, only for `seekTo`
    pub position: Option<f64>,
}

#[napi(object)]
pub struct State {
    pub title: String,
    pub artist: String,
    pub album: String,
    /// In seconds, 0 for a station
    pub duration: f64,
    pub cover_url: Option<String>,
    pub playing: bool,
    /// In seconds
    pub position: f64,
}

#[derive(Default, PartialEq)]
struct Shown {
    title: String,
    artist: String,
    album: String,
    duration: f64,
    cover_url: Option<String>,
}

struct Session {
    controls: MediaControls,
    window: Option<*mut c_void>,
    shown: Option<Shown>,
}

thread_local! {
    // macOS wants its calls on the main thread, which is the one that loads and calls this
    static SESSION: RefCell<Option<Session>> = const { RefCell::new(None) };
}

fn failed(error: impl std::fmt::Debug) -> Error {
    Error::from_reason(format!("{error:?}"))
}

fn named(name: &str) -> Event {
    Event {
        name: name.to_owned(),
        position: None,
    }
}

fn translate(event: MediaControlEvent) -> Option<Event> {
    match event {
        MediaControlEvent::Play => Some(named("play")),
        MediaControlEvent::Pause => Some(named("pause")),
        MediaControlEvent::Toggle => Some(named("playPause")),
        MediaControlEvent::Stop => Some(named("stop")),
        MediaControlEvent::Next => Some(named("next")),
        MediaControlEvent::Previous => Some(named("previous")),
        MediaControlEvent::SetPosition(MediaPosition(to)) => Some(Event {
            name: "seekTo".to_owned(),
            position: Some(to.as_secs_f64()),
        }),
        _ => None,
    }
}

/// `window` is what `getNativeWindowHandle` of the main window gives, which only Windows needs
#[napi]
pub fn start(window: Option<Buffer>, on_event: Function<Event, ()>) -> Result<()> {
    let window = window
        .map(|handle| {
            <[u8; std::mem::size_of::<usize>()]>::try_from(handle.as_ref())
                .map(|bytes| usize::from_ne_bytes(bytes) as *mut c_void)
        })
        .transpose()
        .map_err(failed)?;
    if cfg!(target_os = "windows") && window.is_none() {
        return Err(Error::from_reason("Windows needs the handle of the window"));
    }
    let events = on_event
        .build_threadsafe_function()
        .callee_handled::<false>()
        .weak::<true>()
        .build()?;
    let mut controls = MediaControls::new(PlatformConfig {
        display_name: "Tunelle",
        dbus_name: "tunelle",
        hwnd: window,
    })
    .map_err(failed)?;
    controls
        .attach(move |event| {
            translate(event)
                .map(|event| events.call(event, ThreadsafeFunctionCallMode::NonBlocking));
        })
        .map_err(failed)?;
    SESSION.set(Some(Session {
        controls,
        window,
        shown: None,
    }));
    Ok(())
}

#[cfg(target_os = "windows")]
fn clear_cover(window: Option<*mut c_void>) -> windows::core::Result<()> {
    use windows::Media::{MediaPlaybackType, SystemMediaTransportControls};
    use windows::Win32::Foundation::HWND;
    use windows::Win32::System::WinRT::ISystemMediaTransportControlsInterop;

    let interop = windows::core::factory::<
        SystemMediaTransportControls,
        ISystemMediaTransportControlsInterop,
    >()?;
    let controls: SystemMediaTransportControls =
        unsafe { interop.GetForWindow(HWND(window.unwrap_or_default())) }?;
    let display = controls.DisplayUpdater()?;
    display.ClearAll()?;
    display.SetType(MediaPlaybackType::Music)
}

// macOS keeps no artwork when the next metadata has none
#[cfg(target_os = "macos")]
fn clear_cover(_window: Option<*mut c_void>) -> std::result::Result<(), std::convert::Infallible> {
    Ok(())
}

fn seconds(value: f64) -> Duration {
    Duration::try_from_secs_f64(value).unwrap_or_default()
}

fn show(session: &mut Session, next: Shown) -> Result<()> {
    if session.shown.as_ref() == Some(&next) {
        return Ok(());
    }
    // Windows keeps the thumbnail of the track before unless the display is cleared
    if next.cover_url.is_none()
        && session
            .shown
            .as_ref()
            .is_some_and(|shown| shown.cover_url.is_some())
    {
        clear_cover(session.window).map_err(failed)?;
    }
    let metadata = MediaMetadata {
        title: Some(&next.title),
        artist: Some(&next.artist),
        album: Some(&next.album),
        duration: Some(seconds(next.duration)).filter(|duration| !duration.is_zero()),
        cover_url: next.cover_url.as_deref(),
    };
    // a cover that can not be read must not keep the title of the track before on screen
    let result = session
        .controls
        .set_metadata(metadata.clone())
        .map_err(failed);
    if result.is_err() {
        session
            .controls
            .set_metadata(MediaMetadata {
                cover_url: None,
                ..metadata
            })
            .map_err(failed)?;
    }
    session.shown = Some(next);
    result
}

fn apply(session: &mut Session, state: State) -> Result<()> {
    let State {
        title,
        artist,
        album,
        duration,
        cover_url,
        playing,
        position,
    } = state;
    let shown = show(
        session,
        Shown {
            title,
            artist,
            album,
            duration,
            cover_url,
        },
    );
    let progress = Some(MediaPosition(seconds(position)));
    let playback = if playing {
        MediaPlayback::Playing { progress }
    } else {
        MediaPlayback::Paused { progress }
    };
    // after the metadata, which drops the position on macOS
    session.controls.set_playback(playback).map_err(failed)?;
    shown
}

#[napi]
pub fn update(state: State) -> Result<()> {
    SESSION.with_borrow_mut(|session| {
        session
            .as_mut()
            .map_or(Ok(()), |session| apply(session, state))
    })
}

/// Takes the controls away, `start` brings them back
#[napi]
pub fn close() -> Result<()> {
    let Some(mut session) = SESSION.take() else {
        return Ok(());
    };
    session
        .controls
        .set_playback(MediaPlayback::Stopped)
        .map_err(failed)?;
    clear_cover(session.window).map_err(failed)?;
    session
        .controls
        .set_metadata(MediaMetadata::default())
        .map_err(failed)
}
