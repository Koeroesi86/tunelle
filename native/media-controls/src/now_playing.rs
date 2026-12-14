//! MPNowPlayingInfoCenter and MPRemoteCommandCenter of macOS, parts adapted from souvlaki (see NOTICE)

use std::ptr::NonNull;
use std::time::Duration;

use block2::RcBlock;
use objc2::rc::Retained;
use objc2::runtime::{AnyObject, ProtocolObject};
use objc2::AnyThread;
use objc2_app_kit::NSImage;
use objc2_core_foundation::CGSize;
use objc2_foundation::{NSMutableDictionary, NSNumber, NSString, NSURL};
use objc2_media_player::{
    MPChangePlaybackPositionCommandEvent, MPMediaItemArtwork, MPMediaItemPropertyAlbumTitle,
    MPMediaItemPropertyArtist, MPMediaItemPropertyArtwork, MPMediaItemPropertyPlaybackDuration,
    MPMediaItemPropertyTitle, MPNowPlayingInfoCenter, MPNowPlayingInfoPropertyDefaultPlaybackRate,
    MPNowPlayingInfoPropertyElapsedPlaybackTime, MPNowPlayingInfoPropertyPlaybackRate,
    MPNowPlayingPlaybackState, MPRemoteCommand, MPRemoteCommandCenter, MPRemoteCommandEvent,
    MPRemoteCommandHandlerStatus,
};

use crate::addon::{Emit, Track};

/// What `close` needs to take back one handler
struct Registration {
    command: Retained<MPRemoteCommand>,
    token: Retained<AnyObject>,
    was_enabled: bool,
}

pub struct Controls {
    registrations: Vec<Registration>,
    info: Retained<NSMutableDictionary<NSString, AnyObject>>,
    artwork: Option<Retained<MPMediaItemArtwork>>,
}

fn register(
    command: Retained<MPRemoteCommand>,
    handler: impl Fn(&MPRemoteCommandEvent) -> MPRemoteCommandHandlerStatus + 'static,
) -> Registration {
    let block = RcBlock::new(move |event: NonNull<MPRemoteCommandEvent>| {
        // SAFETY: the event lives as long as the call of the handler
        handler(unsafe { event.as_ref() })
    });
    // SAFETY: the block has the signature of a handler, and the command center copies it
    unsafe {
        let was_enabled = command.isEnabled();
        command.setEnabled(true);
        let token = command.addTargetWithHandler(&block);
        Registration {
            command,
            token,
            was_enabled,
        }
    }
}

fn register_all(emit: Emit) -> Vec<Registration> {
    // SAFETY: the shared command center and its commands are always there
    let (commands, seek) = unsafe {
        let center = MPRemoteCommandCenter::sharedCommandCenter();
        (
            [
                (center.playCommand(), "play"),
                (center.pauseCommand(), "pause"),
                (center.togglePlayPauseCommand(), "playPause"),
                (center.stopCommand(), "stop"),
                (center.nextTrackCommand(), "next"),
                (center.previousTrackCommand(), "previous"),
            ],
            center.changePlaybackPositionCommand(),
        )
    };
    let seeked = emit.clone();
    let seek = register(Retained::into_super(seek), move |event| {
        let Some(event) = event.downcast_ref::<MPChangePlaybackPositionCommandEvent>() else {
            return MPRemoteCommandHandlerStatus::CommandFailed;
        };
        // SAFETY: a getter of the event that was just checked to be one of a position
        seeked("seekTo", Some(unsafe { event.positionTime() }));
        MPRemoteCommandHandlerStatus::Success
    });
    commands
        .into_iter()
        .map(|(command, name)| {
            let emit = emit.clone();
            register(command, move |_| {
                emit(name, None);
                MPRemoteCommandHandlerStatus::Success
            })
        })
        .chain([seek])
        .collect()
}

fn artwork(url: &str) -> Result<Retained<MPMediaItemArtwork>, String> {
    // read here and now: it is a small file that the app has just written
    let image = NSURL::URLWithString(&NSString::from_str(url))
        .and_then(|url| NSImage::initWithContentsOfURL(NSImage::alloc(), &url))
        .ok_or_else(|| format!("The cover can not be read: {url}"))?;
    let size = image.size();
    // the block owns the image, so the pointer that it gives stays valid
    let handler = RcBlock::new(move |_: CGSize| NonNull::from(&*image));
    // SAFETY: the block has the signature of a request handler, and the artwork copies it
    Ok(unsafe {
        MPMediaItemArtwork::initWithBoundsSize_requestHandler(
            MPMediaItemArtwork::alloc(),
            size,
            &handler,
        )
    })
}

impl Controls {
    pub fn new(_window: Option<usize>, emit: Emit) -> Result<Self, String> {
        Ok(Self {
            registrations: register_all(emit),
            info: NSMutableDictionary::new(),
            artwork: None,
        })
    }

    fn set(&self, key: &NSString, value: &AnyObject) {
        // SAFETY: the keys are those of MediaPlayer, and each value is of the type of its key
        unsafe {
            self.info
                .setObject_forKey(value, ProtocolObject::from_ref(key))
        };
    }

    fn publish(&self) {
        // SAFETY: the dictionary holds only what `set` put there
        unsafe { MPNowPlayingInfoCenter::defaultCenter().setNowPlayingInfo(Some(&self.info)) };
    }

    /// `play` publishes it
    pub fn show(&mut self, track: &Track, cover_changed: bool) -> Result<(), String> {
        let mut cover = Ok(());
        if cover_changed {
            let loaded = track.cover_url.as_deref().map(artwork).transpose();
            cover = loaded.as_ref().map(|_| ()).map_err(String::clone);
            self.artwork = loaded.unwrap_or_default();
        }
        self.info.removeAllObjects();
        // SAFETY: constants of MediaPlayer
        unsafe {
            self.set(MPMediaItemPropertyTitle, &NSString::from_str(&track.title));
            self.set(
                MPMediaItemPropertyArtist,
                &NSString::from_str(&track.artist),
            );
            self.set(
                MPMediaItemPropertyAlbumTitle,
                &NSString::from_str(&track.album),
            );
            if !track.duration.is_zero() {
                self.set(
                    MPMediaItemPropertyPlaybackDuration,
                    &NSNumber::new_f64(track.duration.as_secs_f64()),
                );
            }
            if let Some(artwork) = &self.artwork {
                self.set(MPMediaItemPropertyArtwork, artwork);
            }
        }
        cover
    }

    pub fn play(&mut self, playing: bool, position: Duration) -> Result<(), String> {
        let rate = NSNumber::new_f64(if playing { 1.0 } else { 0.0 });
        // SAFETY: constants of MediaPlayer
        unsafe {
            self.set(
                MPNowPlayingInfoPropertyElapsedPlaybackTime,
                &NSNumber::new_f64(position.as_secs_f64()),
            );
            self.set(MPNowPlayingInfoPropertyPlaybackRate, &rate);
            self.set(
                MPNowPlayingInfoPropertyDefaultPlaybackRate,
                &NSNumber::new_f64(1.0),
            );
        }
        self.publish();
        // SAFETY: a setter of the shared info center
        unsafe {
            MPNowPlayingInfoCenter::defaultCenter().setPlaybackState(if playing {
                MPNowPlayingPlaybackState::Playing
            } else {
                MPNowPlayingPlaybackState::Paused
            })
        };
        Ok(())
    }

    /// Removes only its own handlers: those of Chromium are on the same commands
    pub fn close(&mut self) -> Result<(), String> {
        // SAFETY: each token is the one that its command gave
        self.registrations
            .drain(..)
            .for_each(|registration| unsafe {
                registration.command.removeTarget(Some(&registration.token));
                registration.command.setEnabled(registration.was_enabled);
            });
        // SAFETY: setters of the shared info center
        unsafe {
            let center = MPNowPlayingInfoCenter::defaultCenter();
            center.setNowPlayingInfo(None);
            center.setPlaybackState(MPNowPlayingPlaybackState::Stopped);
        }
        Ok(())
    }
}
