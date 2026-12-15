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

What this gives is the samples of the file unchanged by the engine. It is bit-perfect only on an exclusive device (see [native-engine-device.md](native-engine-device.md)) and at a rate and channel count the device takes, as otherwise the engine or the system converts; on macOS the bit depth of the device matters too ([hog mode](native-engine-device.md#macos-hog-mode-hogrs)). 16 and 24 bit integer and 32 bit float samples fit the `f32` of the engine; a 32 bit integer sample is kept to its upper 24 bits (rounded, the setting says so), as the 32 bit converters that take 24 bit in the top of the word do, and no integer path to an `S32` device or `f64` sample was made for it: whether a real file or device uses more than 24 bits was not looked into. A test of the engine compares 16 and 24 bit samples after `render` with those of the file, and one shows that 32 bit samples come back within half a step of the `f32`; what a device puts out was not measured.

## Media controls

On macOS the app stays running after its window closes, so the main process stops the engine with the window.

On Linux the MPRIS service ([mpris.md](mpris.md)) is fed by the state of the page, so the engine changes nothing. On macOS and Windows the main process shows them while the engine is on, see [native-media-controls.md](native-media-controls.md).

## Spectrum

The bars read an analyser. With the engine on, `engine-spectrum.ts` stands in for it: each read gives the bytes that came last and sends `spectrum`, at most 30 times a second, so nothing is computed for a window that draws no bars. The engine answers with what an `AnalyserNode` of 2048 samples and smoothing 0.8 would give (`native/engine/src/spectrum.rs`), of the sound after the volume and the normalization gain and before the equalizer. It hears the window that ends as far before the last rendered sample as the queue of the device holds (`Sink::queued_frames`: 4 chunks and the one the stream holds, so 5 chunks, for a full queue, which it is while rendering runs ahead), so the bars follow what is heard to within the buffer of the device, which the engine does not know and which is not counted (see [native-engine-device.md](native-engine-device.md)). The file output has no queue and no delay. Not checked on a device by eye with a bass hit. The bytes differ from those of Chromium by at most 13 steps of 255 in a few bins (see [the engine against Chromium](native-engine-chromium.md)).

`e2e/functional/native-engine.spec.ts` turns the setting on in the built app and reads what the engine writes: `TUNELLE_ENGINE_OUTPUT=file:<path>` with `TUNELLE_ENGINE_REALTIME=1`, the binary from `TUNELLE_ENGINE`. It checks play, next, pause and resume of the library, a station that drops and is paused, and the tracks of a Subsonic server, not a sound device. The engine has no media element, so the helpers of `e2e/support/player.ts` that read `window.activeAudio` (`currentTime`, `skipToEnd`, `expectPlaying`) do not work with it.

The helpers of `e2e/support/player.ts` (`currentTime`, `skipToEnd`, `expectPlaying`, `expectPaused`) work with both players: the engine renders no audio element, so they read the seek bar (its value and its length) and the Play button when `window.activeAudio` finds none. Soak of the engine: [the soak run](../development/soak-run.md#the-native-engine).
