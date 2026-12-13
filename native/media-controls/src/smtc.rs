//! SystemMediaTransportControls of Windows, parts adapted from souvlaki (see NOTICE)

use std::ffi::c_void;
use std::io::Write;
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::Duration;

use windows::core::{factory, Error, Ref, Result, HSTRING};
use windows::Foundation::{TimeSpan, TypedEventHandler};
use windows::Media::{
    MediaPlaybackStatus, MediaPlaybackType, PlaybackPositionChangeRequestedEventArgs,
    SystemMediaTransportControls, SystemMediaTransportControlsButton as Button,
    SystemMediaTransportControlsButtonPressedEventArgs, SystemMediaTransportControlsDisplayUpdater,
    SystemMediaTransportControlsTimelineProperties,
};
use windows::Storage::StorageFile;
use windows::Storage::Streams::RandomAccessStreamReference;
use windows::Win32::Foundation::{E_INVALIDARG, HWND};
use windows::Win32::System::WinRT::ISystemMediaTransportControlsInterop;

use crate::addon::{Emit, Track};
use crate::file_url::windows_path;

pub struct Controls {
    smtc: SystemMediaTransportControls,
    display: SystemMediaTransportControlsDisplayUpdater,
    timeline: SystemMediaTransportControlsTimelineProperties,
    button_token: Option<i64>,
    position_token: Option<i64>,
    /// Counts the covers, so that one that loads late does not replace a newer one
    cover: Arc<Mutex<u64>>,
}

fn locked(cover: &Mutex<u64>) -> MutexGuard<'_, u64> {
    cover.lock().unwrap_or_else(PoisonError::into_inner)
}

fn command(button: Button) -> Option<&'static str> {
    match button {
        Button::Play => Some("play"),
        Button::Pause => Some("pause"),
        Button::Stop => Some("stop"),
        Button::Next => Some("next"),
        Button::Previous => Some("previous"),
        _ => None,
    }
}

impl Controls {
    pub fn new(window: Option<usize>, emit: Emit) -> Result<Self> {
        let interop =
            factory::<SystemMediaTransportControls, ISystemMediaTransportControlsInterop>()?;
        let window = HWND(window.unwrap_or_default() as *mut c_void);
        // SAFETY: the handle is the one of the main window, and Windows refuses one that is not
        let smtc: SystemMediaTransportControls = unsafe { interop.GetForWindow(window) }?;
        let mut controls = Self {
            display: smtc.DisplayUpdater()?,
            timeline: SystemMediaTransportControlsTimelineProperties::new()?,
            smtc,
            button_token: None,
            position_token: None,
            cover: Arc::default(),
        };
        let listening = controls.listen(emit);
        if listening.is_err() {
            // the error of the start is the one to report
            let _ = controls.close();
        }
        listening.map(|()| controls)
    }

    fn listen(&mut self, emit: Emit) -> Result<()> {
        let pressed = emit.clone();
        let button = TypedEventHandler::new(
            move |_, args: Ref<SystemMediaTransportControlsButtonPressedEventArgs>| {
                if let Some(name) = command(args.ok()?.Button()?) {
                    pressed(name, None);
                }
                Ok(())
            },
        );
        self.button_token = Some(self.smtc.ButtonPressed(&button)?);
        let seek = TypedEventHandler::new(
            move |_, args: Ref<PlaybackPositionChangeRequestedEventArgs>| {
                let position = Duration::from(args.ok()?.RequestedPlaybackPosition()?);
                emit("seekTo", Some(position.as_secs_f64()));
                Ok(())
            },
        );
        self.position_token = Some(self.smtc.PlaybackPositionChangeRequested(&seek)?);
        self.smtc.SetIsEnabled(true)?;
        self.smtc.SetIsPlayEnabled(true)?;
        self.smtc.SetIsPauseEnabled(true)?;
        self.smtc.SetIsStopEnabled(true)?;
        self.smtc.SetIsNextEnabled(true)?;
        self.smtc.SetIsPreviousEnabled(true)
    }

    pub fn show(&mut self, track: &Track, cover_changed: bool) -> Result<()> {
        if cover_changed {
            // Windows keeps the thumbnail of the track before unless the display is cleared
            let mut generation = locked(&self.cover);
            *generation += 1;
            self.display.ClearAll()?;
        }
        self.display.SetType(MediaPlaybackType::Music)?;
        let music = self.display.MusicProperties()?;
        music.SetTitle(&HSTRING::from(&track.title))?;
        music.SetArtist(&HSTRING::from(&track.artist))?;
        music.SetAlbumTitle(&HSTRING::from(&track.album))?;
        self.display.Update()?;
        let end = TimeSpan::from(track.duration);
        self.timeline.SetStartTime(TimeSpan::default())?;
        self.timeline.SetMinSeekTime(TimeSpan::default())?;
        self.timeline.SetEndTime(end)?;
        self.timeline.SetMaxSeekTime(end)?;
        track
            .cover_url
            .as_deref()
            .filter(|_| cover_changed)
            .map_or(Ok(()), |url| self.load_cover(url))
    }

    // not waited for, as a slow file would freeze the window (souvlaki#39)
    fn load_cover(&self, url: &str) -> Result<()> {
        let path = windows_path(url)
            .ok_or_else(|| Error::new(E_INVALIDARG, "The cover is not a file URL"))?;
        let cover = self.cover.clone();
        let display = self.display.clone();
        let wanted = *locked(&self.cover);
        StorageFile::GetFileFromPathAsync(&HSTRING::from(path))?.when(move |file| {
            let generation = locked(&cover);
            if *generation != wanted {
                return;
            }
            let shown = file
                .and_then(|file| RandomAccessStreamReference::CreateFromFile(&file))
                .and_then(|stream| display.SetThumbnail(&stream))
                .and_then(|()| display.Update());
            if let Err(error) = shown {
                // nobody waits for this, and `eprintln!` panics where it can not write
                let _ = writeln!(std::io::stderr(), "The cover was not shown: {error}");
            }
        })
    }

    pub fn play(&mut self, playing: bool, position: Duration) -> Result<()> {
        self.smtc.SetPlaybackStatus(if playing {
            MediaPlaybackStatus::Playing
        } else {
            MediaPlaybackStatus::Paused
        })?;
        self.timeline.SetPosition(TimeSpan::from(position))?;
        self.smtc.UpdateTimelineProperties(&self.timeline)
    }

    pub fn close(&mut self) -> Result<()> {
        *locked(&self.cover) += 1;
        // each is tried, also after one that failed
        [
            self.button_token
                .take()
                .map_or(Ok(()), |token| self.smtc.RemoveButtonPressed(token)),
            self.position_token.take().map_or(Ok(()), |token| {
                self.smtc.RemovePlaybackPositionChangeRequested(token)
            }),
            self.display.ClearAll(),
            self.display.Update(),
            self.smtc.SetPlaybackStatus(MediaPlaybackStatus::Closed),
            self.smtc.SetIsEnabled(false),
        ]
        .into_iter()
        .collect()
    }
}
