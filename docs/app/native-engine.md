# The native audio engine

`native/engine/` is a Rust program that plays decoded PCM outside Chromium. It comes from [#287](https://github.com/Koeroesi86/tunelle/issues/287). The player uses it when "Native audio engine (experimental)" is on in the settings ([the page](native-engine-page.md)); it is off by default, and the page then plays through the [audio context](audio-context.md).

## What exists

- **`native/engine/`** (`cargo test` runs its tests): reads the WAV that the [decoder](decoder-proxy.md) writes (RIFF or RF64; 16, 24 and 32 bit integer, 32 bit float), takes each sample as `sample / 2^(bits - 1)` (the value Chromium gives, see [bit-exact output](bit-exact-output.md)), and applies the volume in `f32`. When no volume, gain, equalizer or conversion changes the samples, they reach the device as `f64`, so all bits of a 32 bit integer file stay ([held device](native-engine-device.md#bit-depth-of-a-held-device)); the file output is `f32`. Playing, pausing, seeking and stopping work on that state. The output is a file of interleaved little endian `f32`, so a test compares every sample, or a sound device (below).
- **`shared/schemas/engine.ts`**: the lines of the protocol. A command is one JSON line on stdin (`load`, `play`, `pause`, `stop`, `seek`, `volume`, `gain`, `equalizer`, `unqueue`, `data`, `spectrum`, `devices`, `device`, `quit`), an event one JSON line on stdout (`ready`, `loaded`, `need`, `position`, `ended`, `advanced`, `error`, `playbackFailed`, `spectrum`, `devices`, `deviceLost`). The Rust types in `native/engine/src/protocol.rs` are the same shapes.
- **`electron/services/engine/engine.ts`**: starts the binary in a process of its own, so a failure in the driver of a device does not reach the window, and gives `send`, `onEvent` and `close`. It starts with the first command of the page (below), and plays to the default device.

## Where the samples come from

`load {path}` reads a WAV file: a whole decode of the cache. Either form may carry `depth`, the [bit depth of the track](native-engine-device.md#bit-depth-of-a-held-device). `load {path, id, size}` is a WAV of `size` bytes that the app has and no file holds, as [windowed decoding](decoder-windowed.md) makes it. `load-track.ts` picks between the two and `serve-bytes.ts` answers. A track of a server is downloaded first and then takes the same way (`load-source-track.ts`); its file is held until the load ends.

- The engine asks with `need {id, offset, bytes}`; the app answers with the line `data {id, offset, length}` followed by `length` raw bytes on stdin. `id` is the one the app gave with the load, so the reads of the current and the queued track are apart.
- **Backpressure:** one question waits at a time, at most 256 KiB, and none while 512 KiB are held ahead.
- **Seek:** the next question has another offset. The app stops its read and starts one there; the engine drops an answer to the old offset.
- **Cancel:** the caller aborts the signal of a load before the next one.
- **End:** an answer of no bytes means that the track has no more. A read that stops before `size` (a decode that failed, or a file that is cut short) gets no answer instead: the app tells the page `readFailed`, which loads the current track once more at its position, then passes over it. That load takes the whole decode. A queued track is dropped from the queue and loaded when its turn comes.
- The engine does not wait for bytes in its loop, so a `pause` or another `load` is read while it has none.

### Radio

`load {path, id}` without a `size` is a WAV of no set length: `load-station.ts` opens the station as the [radio proxy](decoder-sources.md) does and `path` is its uuid. The sizes in the header that ffmpeg writes to a pipe (`0xFFFFFFFF`) say nothing, so the engine reads until an answer of no bytes. `loaded` has no `duration` and a `seek` does nothing. Aborting the signal of the load closes the connection to the station. The decode is read as it arrives, not as the engine plays it (`live-edge.ts`): when more than 8 s are held, all but the newest 1 s (4 s for a station that ran dry) are dropped, in whole frames (the audio elements keep 1 s, having a buffer of their own). The engine holds up to 512 KiB of its own ahead of that. Many stations open with a burst of audio that has aired (Oxygen The 90s Hits: 42 s in 2 s, measured 2026-12-13), and trimming it as it arrived skipped audibly five times. So the samples are handed out only once the burst is over (at most 1 s of audio in 500 ms) and that second is held, or after 5 s. 101 Smooth Jazz sends in lumps, and with 1 s held ran dry six times in 25 s, heard as popping; with 4 s it did not. So a station whose audio arrives after what was handed on has run out is held again until it has 4 s, and is started with 4 s for as long as the app runs: one gap, which only a lumpy station has. Measured 2026-12-16 with an engine simulated at real time, 180 s: the engine held 1.5 s of Oxygen and SomaFM Groove Salad (3 s before), and 101 Smooth Jazz ran dry at 7 s and then not until a hiccup of the network at 119 s that stopped all three, before and after. The page stops a paused station, so nothing piles up while it is paused. A station that stops (`ended`, `loadFailed`, or a `cannot load` error for a stream that ends before its header) is loaded again by the page after the pauses of `client/audio/reconnect.ts`, as with the audio elements. A connection that sends nothing is ended by the idle timeout of the radio proxy, so it needs no watch of its own.

## The player of the main process

`engine-player.ts` is what the page steers: it takes the track paths of the page (a file of the library or an opened one, `radio:<uuid>`, a track of a server), picks the loader and ends a load when another replaces it. `play` and `pause` while a track is still loading are remembered, and a queued track waits for the current one, which would otherwise drop it. A `queue` or `unqueue` in the same moment as the engine says `advanced` can cut the feed of the track that took over. `load` gives `false` when the track could not be loaded and `undefined` when another load came first.

`register-engine-listeners.ts` is the IPC of the player. The page sends `ENGINE_COMMAND` (`load {path, play}`, `queue {path, gain}`, `unqueue`, `play`, `pause`, `stop` and the commands of the engine that need nothing from the app), and hears `ENGINE_EVENT`: the events of the engine but `need`, `loadFailed {path}`, `readFailed {path}`, and `exited` when the engine ended on its own, after which the next command starts another one with nothing loaded. The schemas are `enginePlayerCommandSchema` and `enginePlayerEventSchema`. The page sends it when the [setting](native-engine-page.md) is on.

## Gapless

A queued track follows the current one without a gap, also when its rate or channels differ on a shared device, and the end of the last track is played out before `ended`: [native-engine-gapless.md](native-engine-gapless.md).

## Gain and equalizer

`effects.rs` does to the samples what the [audio context](audio-context.md) does, after the volume: `gain {value}` is the normalization factor of the track (`client/audio/loudness.ts` computes it), glided to with a time constant of 50 ms while playing and taken at once otherwise. `equalizer {bands}` is the chain of filters with the formulas of the `BiquadFilterNode` (Q 1, shelf slope 1), `f32` between the bands; the bands are the caller's, so the frequencies stay in `client/constants/equalizer.ts`. A flat band leaves every bit. A sample that is not finite (a damaged 32 bit float file) is silence, and a filter whose output leaves the range of `f32` starts over, as one such value would stay in its history. Both stay across loads, the history of the filters does not. Nothing clips the output: a boost can go over full scale, which the device path cuts.

The unit test compares with samples that an `OfflineAudioContext` of the app's Electron made of three impulses at 48 kHz with the bass preset (ten `BiquadFilterNode`s in a row, run with `electron --no-sandbox` from a script outside the repository). Whole files at 44.1 to 192 kHz, the resampler and the spectrum were compared too, with numbers: [the engine against Chromium](native-engine-chromium.md).

## Running it

Starting the engine in development, the fallback without a binary and a failed build: [native-engine-running.md](native-engine-running.md).

## Device output

Playing to a sound device, what was measured, and choosing or losing a device: [native-engine-device.md](native-engine-device.md).

## Channels and rate

`convert.rs` brings a file to the format of the output, after the volume and before the gain and the equalizer, which therefore run at the rate of the output, as the audio context does. A format that the output takes is not touched.

- **Channels:** 4, 6 and 8 keep their channels [where the device has them](native-engine-multichannel.md), else more than two are mixed to two. Mono, quad and 5.1 follow [the specification](https://webaudio.github.io/web-audio-api/#channel-up-mixing-and-down-mixing) of Web Audio (5.1 drops the low frequency channel). The layouts it leaves open are mixed as a player does, in ffmpeg's order, the low frequency channel dropped: 3 (L R C) `L + C/√2`; 5 (L R C BL BR) `L + (C + BL)/√2`; 7 (L R C LFE BC SL SR) `L + (C + SL)/√2 + BC/2`; 8 (L R C LFE BL BR SL SR) `L + C/√2 + (SL + BL)/2`. The sum is not scaled down, so quad and 5.1 are as loud as in the audio context, and it is cut instead (next point). The audio context keeps only the first two channels of 3, 5, 7 and 8 ([measured](native-engine-chromium.md#channels)). Another count keeps its first two channels; a mono file stays mono unless the device only has two.
- **Over full scale:** a mix, the gain or the equalizer can pass 1.0. `Player::render` cuts at ±1.0 once, after the effects, so an `f32` device and the integer formats get the same samples. A plain file in bit-perfect output has no mix and no effect and is not cut.
- **Rate:** kept when the device has it, else the default rate of the device (what Chromium resamples to), else the nearest. The resampler is a windowed sinc of its own (64 zero crossings a side, Kaiser 8, cut at 95 % of the lower Nyquist frequency), so no crate is added. It is not the same filter as that of Chromium and is compared by the level of tones (flat to 20 kHz, over 80 dB down above the cut), see [the engine against Chromium](native-engine-chromium.md). `alsa:default` and the sound servers take any rate, so there the system resamples, not the engine. Far enough down (768 kHz to 44.1 kHz) its first chunk gives no frame, so the engine waits only when it lacks bytes of the host, not when a render is empty, which would stall a file for ever.

## In the package

`npm run dist` builds the release binary with the `device` feature (`scripts/release/build-engine.js`), and `extraResources` copies it into `resources/engine/` with `THIRD-PARTY-LICENSES.txt`, the license files of its crates. It is built on the system it is for, so nothing is cross-compiled. `npm run check:dist` fails when either file is missing or the binary does not start with its device output. The app starts it when the [setting](native-engine-page.md) is on.

## The page

The setting, what the page sends, the media controls and the spectrum are in [native-engine-page.md](native-engine-page.md).

## Why a process and not an addon

The issue suggests a native addon in a `utilityProcess`. A program with pipes needs no rebuild for each Electron version, a crash of it ends one process, and it can be started by hand to listen to a file. The line protocol can move into an addon later without a change to the callers.

## What is not done

- The criteria of the issue (the device changes format, other applications can not play, no glitches) on macOS and Windows: [exclusive output](native-engine-device.md#exclusive-output-on-macos-and-windows) is written for both and has not run on either ([#837](https://github.com/Koeroesi86/tunelle/issues/837), [#878](https://github.com/Koeroesi86/tunelle/issues/878)).
- Nobody has listened to it on a device, or unplugged one while it plays ([#843](https://github.com/Koeroesi86/tunelle/issues/843)).
- Output is at most stereo ([#869](https://github.com/Koeroesi86/tunelle/issues/869)) and keeps 24 bits of 32 bit integer files ([#870](https://github.com/Koeroesi86/tunelle/issues/870)).
- The Web Audio path is still there, as the default.
