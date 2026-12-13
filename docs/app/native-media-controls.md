# The media controls of macOS and Windows with the native engine

A part of [the page and the native audio engine](native-engine-page.md).

`navigator.mediaSession` shows controls only for a media element that plays, and the engine has none. So while the [native engine](native-engine.md) is on, the main process owns SMTC (Windows) and Now Playing (macOS) through a Node-API addon of our own, over Microsoft's [`windows`](https://crates.io/crates/windows) crate and [`objc2-media-player`](https://crates.io/crates/objc2-media-player). It replaced [`souvlaki`](https://crates.io/crates/souvlaki), which is before 1.0 and has no stable alternative; parts are adapted from it, so its license is in `native/media-controls/NOTICE`, which the build adds to `THIRD-PARTY-LICENSES.txt`. With the engine off, the page uses `navigator.mediaSession`. Linux has its [MPRIS service](mpris.md) either way.

Nothing of this was tried on a real Mac or Windows machine, and CI can not show it.

## The parts

- `native/media-controls/`: the addon, `start(window, onEvent)`, `update(state)` and `close()`. The system is in `smtc.rs` and `now_playing.rs`, the interface in `addon.rs`. On Linux the library is empty; `cargo test` runs there what needs no system (`file_url.rs`).
- `electron/services/media-controls/media-controls.ts`: loads it with `process.dlopen` for the first track, and checks its events with Zod. A state without a track takes the controls away. An addon that does not load or start is logged once and leaves the app without controls.
- `register-mpris-listeners.ts` feeds it from the channels of MPRIS (`MPRIS_STATE`, `MPRIS_COVER`, `MPRIS_COMMAND`); the cover is written under `userData/media-controls`.
- The page sends them when `capabilities.engineControls` is true and the setting is on (`desktop-controls.ts`), and sends an idle state when it is turned off.

## Traps

- **Cover:** the app passes a file URL. macOS reads it with `NSImage` on the main thread, as it is a small local file. Windows has no `StorageFile` from a URL, so the addon turns it into a path (`file_url.rs`).
- **Slow cover on Windows:** waiting for the file on the main thread freezes the window ([souvlaki#39](https://github.com/Sinono3/souvlaki/issues/39)), so the thumbnail is set when it has loaded, unless a newer cover was asked for. Its failure only goes to stderr. A bad cover on macOS fails the update, after the rest of the metadata is set.
- **Stale thumbnail on Windows:** the display keeps it, so the addon clears the display when the cover changes.
- **Handlers:** `close()` removes only those that `start()` added, by their tokens, as Chromium uses the same command center on macOS; `removeTarget(nil)` would remove its handlers too. The enabled state of each command is put back.
- **Buttons:** fast forward and rewind of Windows are not enabled, as the commands of the page have no relative seek.

## To try on a real system

The controls appear with the title, artist, album and cover; play, pause, next, previous and the seek bar work, also from the media keys; the position moves on and jumps with a seek in the app; a track without a cover shows none of the one before; a station shows no seek bar; the controls are gone after the engine is turned off, and those of the audio elements work afterwards also after several times off and on; closing the window on macOS; a cover with spaces or accents in the path of the profile shows on Windows.

## Build and package

`npm run dist` on macOS and Windows builds it (`scripts/release/build-media-controls.js`), and `extraResources` copies `media-controls.node` with `THIRD-PARTY-LICENSES.txt` into `resources/media-controls/`. It is built on the system it is for. `npm run check:dist` fails when a file is missing or the addon does not load. The ad hoc signing of the macOS bundle covers it; Windows has no certificate, so it is unsigned as the rest.

To check the platform code from another system: `rustup target add x86_64-pc-windows-msvc aarch64-apple-darwin`, then `cargo clippy --target <target>` in `native/media-controls`. It type-checks, it does not link. For `npm run dev`, `cargo build` there, copy the library to a name that ends in `.node` and set `TUNELLE_MEDIA_CONTROLS` to its path.
