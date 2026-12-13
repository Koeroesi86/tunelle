# The page and the native audio engine

A part of [native-engine.md](native-engine.md).

## The page as a remote control

"Native audio engine (experimental)" in the settings is off by default. When it is on, `EngineAudioComponent` renders in place of the audio elements and `setTransport` of the [audio context](audio-context.md) hands play, pause and seek to it, so the player controls stay as they are. Switching pauses, as the other player holds nothing yet.

It does load, play and pause, seek, volume, the end of a track, a file that does not load and an engine that exits (the next play loads again where it was). It sends the normalization gain and the equalizer, and queues the track that follows, and plays on the chosen [output device](native-engine-device.md). On `advanced` it steps the queue without a load, and drops the seek to 0 that the new track brings, which would rewind it. It was not listened to.

## Media controls

On Linux the MPRIS service ([mpris.md](mpris.md)) is fed by the state of the page, so the engine changes nothing. On macOS and Windows `navigator.mediaSession` shows controls only for a media element that plays: `use-silent-media-session.ts` plays a silent WAV in a loop while the engine plays, and gives the position of the engine to `setPositionState`. The metadata and the play, pause, previous and next keys are those of `use-media-session.ts`. Seeking from the controls of the system moves the silent element only.

SMTC and `MPNowPlayingInfoCenter` of our own would need a native addon, as Electron has no API for them and the engine is a process without a window. The silent element holds an output stream of Chromium on the default device, which has to be solved before exclusive mode. Nothing of this was tried on macOS or Windows.

## Spectrum

The bars read an analyser. With the engine on, `engine-spectrum.ts` stands in for it: each read gives the bytes that came last and sends `spectrum`, at most 30 times a second, so nothing is computed for a window that draws no bars. The engine answers with what an `AnalyserNode` of 2048 samples and smoothing 0.8 would give (`native/engine/src/spectrum.rs`), of the sound after the volume and the normalization gain and before the equalizer. It hears the samples that were last rendered, so the bars lead the sound by the queue and the buffer of the device (see [native-engine-device.md](native-engine-device.md)). The bytes were not compared with those of Chromium.

`e2e/functional/native-engine.spec.ts` turns the setting on in the built app and reads what the engine writes: `TUNELLE_ENGINE_OUTPUT=file:<path>` with `TUNELLE_ENGINE_REALTIME=1`, the binary from `TUNELLE_ENGINE`. It checks play, next, pause and resume, not a sound device.
