# Running the native audio engine

A part of [native-engine.md](native-engine.md).

## Running it

`npm run dev` builds the engine (release, with the device output) and sets `TUNELLE_ENGINE`, unless it is set; when the build fails it warns and the app runs without the engine. `cargo` of `~/.cargo/bin` is used when none is on `PATH`. `npm start` does not build: it takes the release binary when `native/engine/target/release` has one.

Without a binary (`TUNELLE_ENGINE` or the one of the package) the app plays with Web Audio and the switch in the settings is disabled; the stored setting stays. The main process looks when it opens the window, and tells the page with `--engine-missing`.

### `npm run dev` warns that the engine was not built

- **Symptom:** `rust-lld: unable to find library -lasound`. Before the fallback above, playback failed with `spawn .../resources/engine/tunelle-engine ENOENT`.
- **Cause:** the ALSA headers are missing. Install `alsa-lib-devel` (Fedora) or `libasound2-dev` (Debian, Ubuntu).
- **Still failing after that:** `native/engine/target` can be shared between an IDE in a Flatpak sandbox and the host, and keeps the link paths of `alsa-sys` of the other one. Run `cargo clean --manifest-path native/engine/Cargo.toml`.

`TUNELLE_ENGINE=<path of the binary>` (`native/engine/target/debug/tunelle-engine` after `cargo build`; a package has it in `resources/engine/`), `TUNELLE_ENGINE_OUTPUT=file:<path>` for the samples and `TUNELLE_ENGINE_REALTIME=1` to render as fast as a device would take the samples (without it the file is written at once). A binary started by hand takes `--rate <hz>` beside `--output file:<path>`: the file is then written at that rate and the engine converts to it, as for a device that has only that rate (not an option of the app; it is how the [comparison with Chromium](native-engine-chromium.md) is made). The engine paces this against a running deadline, not with one sleep per chunk: the macOS CI runner oversleeps a 23 ms sleep to about 74 ms, which played at 0.3 times real time, so the end of a broken station came after the 30 s of the end to end test and it looked like a missing reconnect. To check, compare the growth of the output file with the clock (352,800 bytes a second at 44.1 kHz). `engine.integration.test.ts` builds the binary with `cargo build` and checks the bytes of a 24 bit file, a seek and the volume.

## A device that stops taking sound

- **Symptom:** playback stands still, and pause, skip and stop did nothing until the app was restarted.
- **Cause:** a stream can stop calling for samples without an error that says the device is gone. The engine waited for room in its queue for ever, on the thread that reads the commands.
- **Now:** after 5 s of a full queue (1,000 tries, so that time asleep does not count) the engine says `playbackFailed`, and the next `play` opens the device again. A driver that also blocks when its stream is closed would still hang.
- **How to check:** `cargo test --manifest-path native/engine/Cargo.toml --features device gives_up`. It has not been seen with a real driver; it was found by reading the code.

## Clicks at a pause, a seek or another track

- **Symptom:** a click where the sound stops or jumps.
- **Cause:** the samples were cut between one frame and the next.
- **Now:** the queue fades over 5 ms: out before a pause or a drop of what is queued, in after it. A pause waits for the fade to be heard (the buffer of the device and 35 ms) before it stops the stream. Samples are unchanged outside the fade, so bit-perfect output differs only there.
- **How to check:** `cargo test --manifest-path native/engine/Cargo.toml --features device fades`. That it sounds right was not checked on a device.

## Running out of samples

- **Symptom:** a pop, or a gap, while the computer is busy.
- **Cause:** the queue of the output ran out, and the sound stopped and started between two frames.
- **Now:** the last 5 ms that are queued fade out, what comes next fades in, and the engine writes `underrun` to its errors, which the app logs. The queue also runs out at the end of the last track, whose last 5 ms fade. An underrun below the engine, in the buffer of the device or the sound server, is not seen this way ([load](native-engine-load.md)).
- **How to check:** `cargo test --manifest-path native/engine/Cargo.toml --features device underrun`.
