# Gapless playback of the native audio engine

A part of [native-engine.md](native-engine.md).

## Queue

`load {..., next: {gain}}` queues a track behind the current one; another one replaces it, `unqueue` or a `load` without `next` drops it. It is opened and, when the app gives the bytes, read ahead at once. At the last frame the engine says `position`, `advanced {path}` and `loaded`, and the samples of the two follow each other in the output: the filters keep their history, `gain` of the queued track is taken at once, and two files of the same rate and channel count share the resampler, so it is as if they were one. `ended` is said only when nothing is queued. The app aborts the signal of the old load on `advanced`.

### When the format changes

The device stream stays when the next track opens in the same rate, channels and sample format. On a shared device it stays also when they differ ([#838](https://github.com/Koeroesi86/tunelle/issues/838)): `Sink::follow` (`DeviceSink::follow` in `device.rs`) gives the format of the open stream, and `convert.rs` brings the track to its rate and channels, the end of the old one flushed first, so the join has no pause. It is the engine that resamples then, not the system.

Measured 2026-12-15 (PipeWire null sink, `alsa:default`, `parec` on its monitor, a 440 Hz tone at 1 ms steps): 44.1 kHz to 96 kHz and to 48 kHz left a silence of 120 and 173 ms before, and none that 1 ms shows after. The recording ended early, after the join. The sound itself was not listened to.

It opens again after 200 ms, so that the end of the last track is heard, and that change is not gapless, when:

- the device is held for the engine: an `exclusive:` entry or an `alsa:hw:` one, which play at the rate of the file;
- the rate is matched (bit-perfect on Linux), for the same reason;
- the stream is of 16 bit integers and the file has more bits, or the stream has fewer channels than the file (up to two).

A queued track whose header has not arrived when the current one ends starts when it does, and takes the same way. A station is not queued: the page does not (`queueNext` in `EngineAudioComponent.tsx`), as it never ends by itself, and one queued behind a track plays from far behind the live edge (below). The track after a station is a `load`, not a join.

### A station queued behind a track

Measured 2026-12-15 with the real `serveBytes` and `atLiveEdge`, the same null sink and `parec` as above: a finite 44.1 kHz track of 2000 Hz, then a station queued behind it with `next` (a live WAV of no size, made in real time, a tone whose frequency steps each second and a 50 ms silence at each second as a mark). The station is connected when it is queued, so while the track plays its first seconds are held (4 s, then up to 8 s, `live-edge.ts`) and the engine reads 512 KiB of them ahead.

- The join has no gap (none that 10 ms windows show), and the station starts from its first second, not from the live edge. Behind a 12 s track it was heard 11.6 s behind, behind a 30 s one 29.6 s behind for the first 4 s.
- Then the engine reaches what `atLiveEdge` trimmed and jumps ahead, but still plays 9.5 to 10.5 s behind: the 8 s that may be held and the read ahead of the engine come together. So "up to 8 s" was too little, and the delay at the join grows with the length of the track.

That is why the page loads a station when it is its turn, not before. A change that queues one must connect it late, or drop what it holds at the join. The sound was not listened to; the script was not kept (the numbers above are all it gave).

**The end.** With nothing queued, `ended` is sent only once the samples already handed to the device had time to be heard (`tail.rs`: the queue, the chunk the stream holds and 200 ms). Sent with the last render, the page paused the output and about 0.1 s or more of the track was never played. The engine does not block meanwhile: a `load` or `stop` drops the `ended`, a `pause` holds it until `play`, and a `seek` plays on. The file output has no tail, so no test on it shows this; check it by ear on a device.

