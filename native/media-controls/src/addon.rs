//! The JavaScript interface, over the controls of the system it is built for

use std::cell::RefCell;
use std::sync::Arc;
use std::time::Duration;

use napi::bindgen_prelude::{Buffer, Function};
use napi::threadsafe_function::ThreadsafeFunctionCallMode;
use napi::{Error, Result};
use napi_derive::napi;

#[cfg(target_os = "macos")]
use crate::now_playing::Controls;
#[cfg(target_os = "windows")]
use crate::smtc::Controls;

/// Takes the name of a command, and the seconds of a `seekTo`
pub type Emit = Arc<dyn Fn(&'static str, Option<f64>) + Send + Sync>;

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

#[derive(PartialEq)]
pub struct Track {
    pub title: String,
    pub artist: String,
    pub album: String,
    /// Zero for a station
    pub duration: Duration,
    pub cover_url: Option<String>,
}

struct Session {
    controls: Controls,
    shown: Option<Track>,
}

thread_local! {
    // macOS wants its calls on the main thread, which is the one that loads and calls this
    static SESSION: RefCell<Option<Session>> = const { RefCell::new(None) };
}

fn failed(error: impl std::fmt::Debug) -> Error {
    Error::from_reason(format!("{error:?}"))
}

fn seconds(value: f64) -> Duration {
    Duration::try_from_secs_f64(value).unwrap_or_default()
}

/// `window` is what `getNativeWindowHandle` of the main window gives, which only Windows needs
#[napi]
pub fn start(window: Option<Buffer>, on_event: Function<Event, ()>) -> Result<()> {
    let window = window
        .map(|handle| <[u8; std::mem::size_of::<usize>()]>::try_from(handle.as_ref()))
        .transpose()
        .map_err(failed)?
        .map(usize::from_ne_bytes);
    if cfg!(target_os = "windows") && window.is_none() {
        return Err(Error::from_reason("Windows needs the handle of the window"));
    }
    let events = on_event
        .build_threadsafe_function()
        .callee_handled::<false>()
        .weak::<true>()
        .build()?;
    let emit: Emit = Arc::new(move |name, position| {
        let event = Event {
            name: name.to_owned(),
            position,
        };
        events.call(event, ThreadsafeFunctionCallMode::NonBlocking);
    });
    // before the new one, as both write to the same controls of the system
    close()?;
    let controls = Controls::new(window, emit).map_err(failed)?;
    SESSION.set(Some(Session {
        controls,
        shown: None,
    }));
    Ok(())
}

fn apply(session: &mut Session, state: State) -> Result<()> {
    let next = Track {
        title: state.title,
        artist: state.artist,
        album: state.album,
        duration: seconds(state.duration),
        cover_url: state.cover_url,
    };
    let mut shown = Ok(());
    if session.shown.as_ref() != Some(&next) {
        let cover_changed = session
            .shown
            .as_ref()
            .is_none_or(|last| last.cover_url != next.cover_url);
        shown = session.controls.show(&next, cover_changed).map_err(failed);
        // kept after a failure too, so that a bad cover is reported once
        session.shown = Some(next);
    }
    session
        .controls
        .play(state.playing, seconds(state.position))
        .map_err(failed)?;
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
    SESSION
        .take()
        .map_or(Ok(()), |mut session| session.controls.close())
        .map_err(failed)
}
