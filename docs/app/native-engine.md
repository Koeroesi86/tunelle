# The native audio engine (spike of #287)

`native/engine/` is a Rust program that plays decoded PCM outside Chromium. It is the first step of [#287](https://github.com/Koeroesi86/tunelle/issues/287): it decides nothing about the output library yet, and the player does not use it. The page still plays through the [audio context](audio-context.md).

## What exists

- **`native/engine/`** (`cargo test` runs its tests): reads the WAV that the [decoder](decoder-proxy.md) writes (RIFF or RF64; 16, 24 and 32 bit integer, 32 bit float), renders it as `f32` (`sample / 2^(bits - 1)`, the value Chromium gives, see [bit-exact output](bit-exact-output.md)), and applies the volume. Playing, pausing, seeking and stopping work on that state. The output is a file of interleaved little endian `f32`, so a test compares every sample. There is no device output yet.
- **`shared/schemas/engine.ts`**: the lines of the protocol. A command is one JSON line on stdin (`load`, `play`, `pause`, `stop`, `seek`, `volume`, `quit`), an event one JSON line on stdout (`ready`, `loaded`, `position`, `ended`, `error`). The Rust types in `native/engine/src/protocol.rs` are the same shapes.
- **`electron/services/engine/engine.ts`**: starts the binary in a process of its own, so a failure in the driver of a device does not reach the window, and gives `send`, `onEvent` and `close`. It is not called by the app yet.

## Running it

`TUNELLE_ENGINE=<path of the binary>` (`native/engine/target/debug/tunelle-engine` after `cargo build`; a package would have it in `resources/engine/`), `TUNELLE_ENGINE_OUTPUT=file:<path>` for the samples and `TUNELLE_ENGINE_REALTIME=1` to render as fast as a device would take the samples (without it the file is written at once). `engine.integration.test.ts` builds the binary with `cargo build` and checks the bytes of a 24 bit file, a seek and the volume.

## Why a process and not an addon

The issue suggests a native addon in a `utilityProcess`. A program with pipes needs no rebuild for each Electron version, a crash of it ends one process, and it can be started by hand to listen to a file. The line protocol can move into an addon later without a change to the callers.

## What is not done

- The device output (`cpal`) and the check of exclusive mode and rate switching on each system: the spike was written where no sound hardware and no ALSA headers are, so the criteria of the issue (the device changes format, other applications can not play, no glitches) are **not tried**.
- Gapless, the equalizer, the normalization gain, resampling, the device list, radio, the media controls, the spectrum, and the page as a remote control: parts 3 to 9 of the issue.
- Packaging (`extraResources`, a build for each system and architecture in `test.yml` and `dist.yml`, `check:dist`) and a CI step for `cargo test`.
