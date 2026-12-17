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

Measured 2026-12-17 (the same null sink and `parec`, `alsa:default` with rate matching, a 3 s 44.1 kHz 24 bit tone and a 96 kHz one queued behind it, the sleep of `DeviceSink::open` set from the environment for the run only): the join has 190 to 200 ms of silence, and the end of the first track plays in full. With the sleep at 100, 50 and 0 ms, 75, 120 and 145 ms of that end were cut and the silence stayed at 150 to 160 ms, so a shorter fixed sleep is not a way out: about 175 ms of the track is still in the queue and the buffer when its last chunk is written, and opening the next stream takes the other 150 ms or so. The 200 ms is right to within about 25 ms here, and the gap is the opening, not the wait. Not measured: a held device (`hw:`, `exclusive:`), a hardware buffer, macOS, Windows; one run for each value; the script was not kept. Opening the next stream before the old one is dropped (tried 2026-12-17, same setup, 3 runs, code not kept) does not help: with the rate matched, the new stream changes the rate of the sink and the old one breaks off while it opens, whatever the wait after it (200, 250 and 300 ms). At 200 ms the join had a dropout of 33 ms at about 3.52 s, the end of the first track was cut at about 3.65 s (about 68 ms of it lost in all) and 83 to 106 ms of silence followed, against 200 ms of silence and nothing cut now. Less silence for a cut end is no gain, so the sleep and the order stay. A held device can not be opened twice at all.

A queued track whose header has not arrived when the current one ends starts when it does, and takes the same way. A station is queued behind a track only in the last 4 s of it, while it plays (`stationLead` and `stationDue` in `EngineAudioComponent.tsx`; a pause or a seek back takes it out again), as one queued earlier plays from far behind the live edge (below). Nothing is queued behind a station, which never ends: the track after it is a `load`, not a join.

### A station queued behind a track

Measured 2026-12-15 with the real `serveBytes` and `atLiveEdge`, the same null sink and `parec` as above: a finite 44.1 kHz track of 2000 Hz, then a station queued behind it with `next` (a live WAV of no size, made in real time, a tone whose frequency steps each second and a 50 ms silence at each second as a mark). The station is connected when it is queued, so while the track plays its first seconds are held (4 s, then up to 8 s, `live-edge.ts`) and the engine reads 512 KiB of them ahead.

- The join has no gap (none that 10 ms windows show), and the station starts from its first second, not from the live edge. Behind a 12 s track it was heard 11.6 s behind, behind a 30 s one 29.6 s behind for the first 4 s.
- Then the engine reaches what `atLiveEdge` trimmed and jumps ahead, but still plays 9.5 to 10.5 s behind: the 8 s that may be held and the read ahead of the engine come together. So "up to 8 s" was too little, and the delay at the join grows with the length of the track.

That is why the page connects a station late. Measured the same day with the station queued N s before the end of a 12 s track (the connection starts then, so it is N s behind at the join), when a station started with 4 s held:

| Lead | Gap at the join | Station behind the live edge |
| --- | --- | --- |
| 6 s (used) | none | 6.0 s |
| 5 s | none | 5.0 s |
| 4 s | about 1 s of silence | 5.1 s |

Since a station starts with 1 s held ([native-engine.md](native-engine.md)), `npx tsx scripts/engine/station-join.ts [lead ...]` repeats it (Linux, `pactl`, `cargo`; the real `serveBytes`, `atLiveEdge` and engine on a null sink that `parec` records, a track of 2000 Hz and a simulated station that is sent in real time). The page queues on the `position` events, and the engine reports a position ahead of what is heard, so the leads are those of the page. On 2026-12-17, one run for each, gaps in 10 ms windows, the delay from the wall clock of the connection to the first mark of the station:

| Lead | Gap at the join | Station behind the live edge |
| --- | --- | --- |
| 6 s (before) | none | 5.6 s |
| 4 s (used) | none | 3.6 s |
| 3 s | none | 2.5 s |
| 2 s | none | 1.5 s |
| 1 s | none | 0.9 s |

The simulated station connects at once. The real one needs its HTTP request and ffmpeg: on a live MP3 into ffmpeg the first byte of the WAV came after 1.03 s (three runs, a source that is itself sent in real time). With that and the 1 s held, 2 s was about the least that did not gap, so the page uses 4 s for 1.5 to 2 s to spare, and a station is about 2 s nearer to live than with 6 s. A station that ran dry holds 4 s again (`lumpy` in `live-edge.ts`), so for it 4 s is the lead of the old table: about 1 s of silence at the join is expected, and was not measured with this script. A first run of the script once heard no station at all (lead 6) and was run again; the cause was not looked for. The sound was not listened to. If the station does not connect, the track ends as it would and the page loads it.

**The end.** With nothing queued, `ended` is sent only once the samples already handed to the device had time to be heard (`tail.rs`: the queue, the chunk the stream holds and 200 ms). Sent with the last render, the page paused the output and about 0.1 s or more of the track was never played. The engine does not block meanwhile: a `load` or `stop` drops the `ended`, a `pause` holds it until `play`, and a `seek` plays on. The file output has no tail, so no test on it shows this; check it by ear on a device.

