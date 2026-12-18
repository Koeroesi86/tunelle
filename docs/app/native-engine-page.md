# The page and the native audio engine

A part of [native-engine.md](native-engine.md).

## The page as a remote control

"Native audio engine (experimental)" in the settings is off by default. When it is on, `EngineAudioComponent` renders in place of the audio elements and `setTransport` of the [audio context](audio-context.md) hands play, pause and seek to it, so the player controls stay as they are. Switching pauses, as the other player holds nothing yet.

It does load, play and pause, seek, volume, the end of a track, a file that does not load and an engine that exits (the next play loads again where it was). It sends the normalization gain and the equalizer, and queues the track that follows, and plays on the chosen [output device](native-engine-device.md). On `advanced` it steps the queue without a load, and drops the seek to 0 that the new track brings, which would rewind it. It was not listened to.

## Failures

A file whose header the engine can not read gives `error` "cannot load {path}: …", which the page handles as `loadFailed`: the next track, or a reconnect for a station. A failure of the output (opening, writing, switching the device, rate matching) or of reading while playing gives `playbackFailed`: the page stops, shows a system notification and does not skip or reconnect, as the next attempt would meet the same device. The next play loads again from the kept position. So that it stays kept, the engine sends no `position` for a `pause` or a `seek` while it has no header of a track.

The engine can outlive the page's player (the setting turned off and on, a window reload) with the device it was told before. The page therefore sends its first choice always, the system default as `device` without an `id`, which a file output takes as no change. A saved device is sent once the list has come.

## Bit-perfect output

"Bit-perfect output" is a switch under the one of the engine, off by default and shown while the engine is on. It is the `bitPerfect` setting, and counts only with `nativeEngine` on. `EngineAudioComponent` then sends volume 1, gain 1 (also for the queued track) and a flat equalizer, on a load and when the switch changes during playback, and sends the stored values again when it is turned off. The mute, volume slider and full volume button and the equalizer page are disabled meanwhile. The keys, the media controls of the system and the remote control may still change the stored volume, which does not reach the engine. Switching it pauses, so the sound, which leaves at full level even if the volume was muted, starts only on play.

On Linux it also sends `matchRate`, before each load and when the switch changes, and the engine asks PipeWire to run the hardware at the rate of the file ([rate switching](native-engine-device.md#rate-switching-through-the-sound-server)).

What this gives is the samples of the file unchanged by the engine. It is bit-perfect only on an exclusive device (see [native-engine-device.md](native-engine-device.md)) and at a rate and channel count the device takes, as otherwise the engine or the system converts. An exclusive device also runs at the [depth of the track](native-engine-device.md#bit-depth-of-a-held-device) (on macOS this has not been tried on hardware).

## Media controls

On macOS the app stays running after its window closes, so the main process stops the engine with the window.

On Linux the MPRIS service ([mpris.md](mpris.md)) is fed by the state of the page, so the engine changes nothing. On macOS and Windows the main process shows them while the engine is on, see [native-media-controls.md](native-media-controls.md).

## Spectrum

The bars read an analyser. With the engine on, `engine-spectrum.ts` stands in for it: each read gives the bytes that came last and sends `spectrum`, at most 30 times a second, so nothing is computed for a window that draws no bars. The engine answers with what an `AnalyserNode` of 2048 samples and smoothing 0.8 would give (`native/engine/src/spectrum.rs`), of the sound after the volume and the normalization gain and before the equalizer. It hears the window that ends as far before the last rendered sample as the queue of the device holds (`Sink::queued_frames`: 4 chunks and the one the stream holds, so 5 chunks, for a full queue, which it is while rendering runs ahead), and on Linux also the delay that the device last reported, without which the bars came 48 to 65 ms before the sound with the [longer buffer](native-engine-load.md) (23 to 42 ms after it with it, 2026-12-18). Elsewhere the buffer of the device is not counted (see [native-engine-device.md](native-engine-device.md)). The file output has no queue and no delay. `spectrum-sync.integration.test.ts` measures it: it plays eight hits of 94 Hz into a null sink, records the sink, and compares when a hit is heard with when its bars rise. On Linux with PipeWire on 2026-12-16 the bars came 10 ms before to 28 ms after the sound, and 76 to 115 ms before it with the delay taken out. It runs where `pactl` reaches a sound server and is skipped elsewhere. A null sink has no hardware behind it, so the latency of a real output (Bluetooth most of all) is not measured, and the check by eye on the same day, in `npm run dev`, which looked right, did not note the device. The bytes differ from those of Chromium by at most 13 steps of 255 in a few bins (see [the engine against Chromium](native-engine-chromium.md)).

`e2e/functional/native-engine.spec.ts` turns the setting on in the built app and reads what the engine writes: `TUNELLE_ENGINE_OUTPUT=file:<path>` with `TUNELLE_ENGINE_REALTIME=1`, the binary from `TUNELLE_ENGINE`. It checks play, next, pause and resume of the library, a station that drops and is paused, and the tracks of a Subsonic server, not a sound device. The engine has no media element, so the helpers of `e2e/support/player.ts` that read `window.activeAudio` (`currentTime`, `skipToEnd`, `expectPlaying`) do not work with it.

The helpers of `e2e/support/player.ts` (`currentTime`, `skipToEnd`, `expectPlaying`, `expectPaused`) work with both players: the engine renders no audio element, so they read the seek bar (its value and its length) and the Play button when `window.activeAudio` finds none. Soak of the engine: [the soak run](../development/soak-run.md#the-native-engine).
