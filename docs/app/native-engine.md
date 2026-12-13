# The native audio engine (spike of #287)

`native/engine/` is a Rust program that plays decoded PCM outside Chromium. It is the first step of [#287](https://github.com/Koeroesi86/tunelle/issues/287): it decides nothing about the output library yet, and the player does not use it. The page still plays through the [audio context](audio-context.md).

## What exists

- **`native/engine/`** (`cargo test` runs its tests): reads the WAV that the [decoder](decoder-proxy.md) writes (RIFF or RF64; 16, 24 and 32 bit integer, 32 bit float), renders it as `f32` (`sample / 2^(bits - 1)`, the value Chromium gives, see [bit-exact output](bit-exact-output.md)), and applies the volume. Playing, pausing, seeking and stopping work on that state. The output is a file of interleaved little endian `f32`, so a test compares every sample, or a sound device (below).
- **`shared/schemas/engine.ts`**: the lines of the protocol. A command is one JSON line on stdin (`load`, `play`, `pause`, `stop`, `seek`, `volume`, `gain`, `equalizer`, `unqueue`, `data`, `devices`, `device`, `quit`), an event one JSON line on stdout (`ready`, `loaded`, `need`, `position`, `ended`, `advanced`, `error`, `devices`, `deviceLost`). The Rust types in `native/engine/src/protocol.rs` are the same shapes.
- **`electron/services/engine/engine.ts`**: starts the binary in a process of its own, so a failure in the driver of a device does not reach the window, and gives `send`, `onEvent` and `close`. It starts with the first command of the page (below), and plays to the default device.

## Where the samples come from

`load {path}` reads a WAV file: a whole decode of the cache. `load {path, id, size}` is a WAV of `size` bytes that the app has and no file holds, as [windowed decoding](decoder-windowed.md) makes it. `load-track.ts` picks between the two and `serve-bytes.ts` answers. A track of a server is downloaded first and then takes the same way (`load-source-track.ts`); its file is held until the load ends.

- The engine asks with `need {id, offset, bytes}`; the app answers with the line `data {id, offset, length}` followed by `length` raw bytes on stdin. `id` is the one the app gave with the load, so the reads of the current and the queued track are apart.
- **Backpressure:** one question waits at a time, at most 256 KiB, and none while 512 KiB are held ahead.
- **Seek:** the next question has another offset. The app stops its read and starts one there; the engine drops an answer to the old offset.
- **Cancel:** the caller aborts the signal of a load before the next one.
- **End:** an answer of no bytes means that the track has no more, so a decode that gives less than it said ends the track there.
- The engine does not wait for bytes in its loop, so a `pause` or another `load` is read while it has none.

### Radio

`load {path, id}` without a `size` is a WAV of no set length: `load-station.ts` opens the station as the [radio proxy](decoder-sources.md) does and `path` is its uuid. The sizes in the header that ffmpeg writes to a pipe (`0xFFFFFFFF`) say nothing, so the engine reads until an answer of no bytes. `loaded` has no `duration` and a `seek` does nothing. Aborting the signal of the load closes the connection to the station. A paused station stops being read once 512 KiB are held, so the server or the idle timeout may drop it: the live edge is part 6 of the issue. A station that stops (`ended`, `loadFailed`, or a `cannot load` error for a stream that ends before its header) is loaded again by the page after the pauses of `client/audio/reconnect.ts`, as with the audio elements. A connection that sends nothing is ended by the idle timeout of the radio proxy, so it needs no watch of its own.

## The player of the main process

`engine-player.ts` is what the page will steer: it takes the track paths of the page (a file of the library or an opened one, `radio:<uuid>`, a track of a server), picks the loader and ends a load when another replaces it. `play` and `pause` while a track is still loading are remembered, and a queued track waits for the current one, which would otherwise drop it. A `queue` or `unqueue` in the same moment as the engine says `advanced` can cut the feed of the track that took over. `load` gives `false` when the track could not be loaded and `undefined` when another load came first.

`register-engine-listeners.ts` is the IPC of the player. The page sends `ENGINE_COMMAND` (`load {path, play}`, `queue {path, gain}`, `unqueue`, `play`, `pause`, `stop` and the commands of the engine that need nothing from the app), and hears `ENGINE_EVENT`: the events of the engine but `need`, `loadFailed {path}`, and `exited` when the engine ended on its own, after which the next command starts another one with nothing loaded. The schemas are `enginePlayerCommandSchema` and `enginePlayerEventSchema`. The page sends it when the setting below is on.

## Gapless

`load {..., next: {gain}}` queues a track behind the current one; another one replaces it, `unqueue` or a `load` without `next` drops it. It is opened and, when the app gives the bytes, read ahead at once. At the last frame the engine says `position`, `advanced {path}` and `loaded`, and the samples of the two follow each other in the output: the filters keep their history, `gain` of the queued track is taken at once, and two files of the same rate and channel count share the resampler, so it is as if they were one. `ended` is said only when nothing is queued. The app aborts the signal of the old load on `advanced`.

The device stream stays when the next track opens in the same rate, channels and sample format. Otherwise it is opened again after 200 ms, so that the end of the last track is heard: that change is not gapless. A queued track whose header has not arrived when the current one ends starts when it does. A station is not queued.

## Gain and equalizer

`effects.rs` does to the samples what the [audio context](audio-context.md) does, after the volume: `gain {value}` is the normalization factor of the track (`client/audio/loudness.ts` computes it), glided to with a time constant of 50 ms while playing and taken at once otherwise. `equalizer {bands}` is the chain of filters with the formulas of the `BiquadFilterNode` (Q 1, shelf slope 1), `f32` between the bands; the bands are the caller's, so the frequencies stay in `client/constants/equalizer.ts`. A flat band leaves every bit. Both stay across loads, the history of the filters does not. Nothing clips the output: a boost can go over full scale, which the device path cuts.

The unit test compares with samples that an `OfflineAudioContext` of the app's Electron made of three impulses at 48 kHz with the bass preset (ten `BiquadFilterNode`s in a row, run with `electron --no-sandbox` from a script outside the repository). Other rates and a whole file were not compared.

## Running it

`TUNELLE_ENGINE=<path of the binary>` (`native/engine/target/debug/tunelle-engine` after `cargo build`; a package has it in `resources/engine/`), `TUNELLE_ENGINE_OUTPUT=file:<path>` for the samples and `TUNELLE_ENGINE_REALTIME=1` to render as fast as a device would take the samples (without it the file is written at once). `engine.integration.test.ts` builds the binary with `cargo build` and checks the bytes of a 24 bit file, a seek and the volume.

## Device output

Playing to a sound device, what was measured, and choosing or losing a device: [native-engine-device.md](native-engine-device.md).

## Channels and rate

`convert.rs` brings a file to the format of the output, after the volume and before the gain and the equalizer, which therefore run at the rate of the output, as the audio context does. A format that the output takes is not touched.

- **Channels:** more than two are mixed to two, on every output, by the speaker layout rules of Web Audio: quad and 5.1 as [the specification](https://webaudio.github.io/web-audio-api/#channel-up-mixing-and-down-mixing) says (5.1 drops the low frequency channel and can go over full scale), 3, 5, 7 and 8 channels keep the first two, so their centre is lost. A mono file stays mono unless the device only has two.
- **Rate:** kept when the device has it, else the default rate of the device (what Chromium resamples to), else the nearest. The resampler is a windowed sinc of its own (64 zero crossings a side, Kaiser 8, cut at 95 % of the lower Nyquist frequency), so no crate is added. It is not compared sample by sample with Chromium's, and it is not the same filter. `alsa:default` and the sound servers take any rate, so there the system resamples, not the engine.

## In the package

`npm run dist` builds the release binary with the `device` feature (`scripts/release/build-engine.js`), and `extraResources` copies it into `resources/engine/` with `THIRD-PARTY-LICENSES.txt`, the license files of its crates. It is built on the system it is for, so nothing is cross-compiled. `npm run check:dist` fails when either file is missing or the binary does not start with its device output. The app starts it when the setting below is on.

## The page as a remote control

"Native audio engine (experimental)" in the settings is off by default. When it is on, `EngineAudioComponent` renders in place of the audio elements and `setTransport` of the [audio context](audio-context.md) hands play, pause and seek to it, so the player controls stay as they are. Switching pauses, as the other player holds nothing yet.

It does load, play and pause, seek, volume, the end of a track, a file that does not load and an engine that exits (the next play loads again where it was). It sends the normalization gain and the equalizer, and queues the track that follows, and plays on the chosen [output device](native-engine-device.md). On `advanced` it steps the queue without a load, and drops the seek to 0 that the new track brings, which would rewind it. It was not listened to.

## Media controls

On Linux the MPRIS service ([mpris.md](mpris.md)) is fed by the state of the page, so the engine changes nothing. On macOS and Windows `navigator.mediaSession` shows controls only for a media element that plays: `use-silent-media-session.ts` plays a silent WAV in a loop while the engine plays, and gives the position of the engine to `setPositionState`. The metadata and the play, pause, previous and next keys are those of `use-media-session.ts`. Seeking from the controls of the system moves the silent element only.

SMTC and `MPNowPlayingInfoCenter` of our own would need a native addon, as Electron has no API for them and the engine is a process without a window. The silent element holds an output stream of Chromium on the default device, which has to be solved before exclusive mode. Nothing of this was tried on macOS or Windows.

## Why a process and not an addon

The issue suggests a native addon in a `utilityProcess`. A program with pipes needs no rebuild for each Electron version, a crash of it ends one process, and it can be started by hand to listen to a file. The line protocol can move into an addon later without a change to the callers.

## What is not done

- The criteria of the issue (the device changes format, other applications can not play, no glitches) on macOS and Windows, and the choice of the library: cpal is not confirmed until exclusive mode on macOS is tried.
- The live edge of a station and the spectrum.
