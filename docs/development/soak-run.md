# The soak run

`e2e/soak/` (`npm run soak` after `npm run build`) plays the built app for a long time and looks for what no shorter test shows: what builds up (`soak.spec.ts`) and what happens minutes into one radio stream (`radio.spec.ts`). `.github/workflows/soak.yml` runs both on Linux, macOS and Windows every Monday and by hand (`gh workflow run soak.yml`). They never run for a pull request.

As no pull request waits for it, a scheduled run that does not pass (a failed, timed out or skipped `soak` job) opens the issue "The scheduled soak run failed" with the `bug` label, or comments on that issue while it is open (the `report` job). A run by hand does not. When a change has to run it or add to it is in `.claude/rules/tests.md`.

## The radio station

`radio.spec.ts` plays one generated station, a FLAC stream sent in real time that the app decodes with its ffmpeg, for `SOAK_RADIO_MINUTES` (10 by default). It is there for a report of one channel going silent after some minutes of radio on macOS ([#591](https://github.com/Koeroesi86/tunelle/issues/591)). Every 30 s it takes all the windows the probe heard since the last time, so none is skipped, and fails when:

- the levels of the two channels differ in any window: the station sends the same on both, so they are equal through gaps and a starved audio thread too,
- either channel is quiet or off the pitch of the station over the 30 s, or
- the app connected to the station a second time, as the minutes would have started over.

Checked on 2026-11-28 by muting the right channel before the destination 45 s into the playback (`connectDestination` in `client/audio/context.ts`): the second stretch failed, with 873 windows that differed.

The same test runs on the native engine ([native engine](../app/native-engine.md)), which writes to a file in real time. Every 30 s it reads the stereo float frames written since the last read and fails when the channels differ in any frame, the quieter one is under 0.1, the pitch is off, fewer than 98% of the frames of the 30 s were written (a starved engine), or the app connected a second time. Checked on Linux on 2026-12-15 with a 1 minute run: 1.32 million frames a stretch, both channels at 0.177, none apart. What it does not show is the sound device of macOS, where the report came from: the file output has no device.

A third test has no file in the way: the engine plays the station on a PipeWire null sink (`e2e/support/null-sink.ts`), which `parec` records. It fails on a silence of 5 ms or more, on fewer than 98% of the seconds recorded, on channels that differ, and when the engine process changes or grows by 5 MB. It is skipped where `pactl` reaches no sound server. To see that it catches a dropout, stop the engine for a second while it runs (`kill -STOP`, then `kill -CONT`): on 2026-12-16 that was one dropout of 993 ms. A 10 minute run that day had none, and the engine stayed at 9.6 MB. A null sink has no hardware, so the underruns of a real device are not seen.

What it does not show: the other formats of a station (MP3, AAC, Ogg), a change of format within one connection, the output devices of macOS (the window runs without audio output) and Bluetooth. A reconnect from mono to stereo is in `e2e/functional/radio-failures.spec.ts`.

## The two kinds of round

These and the sections below are of `soak.spec.ts`. `SOAK_ROUNDS` (10 by default) says how many rounds of each kind are judged, after one that fills the caches and the pools. First come all the changes of track, then all the changes of output.

A round of changes of track:

- In three albums (generated FLAC, which a window decodes; WMA and MP3, which are decoded whole to a file) 8 tracks each are left to end by a seek to their last 1.2 s, then Next three times and Previous once leave decodes before they are done.
- The three changes of the generated album are recorded to their ends ([measuring gapless playback](gapless-measurement.md)).

A round of changes of output: the output goes to a second device at 96 kHz, which is unplugged, plugged in and left for the default, so four audio contexts come one after the other.

After each round, paused, every decoder has to end and no `.part` file may stay in the decoder cache. Then the numbers are taken. The run fails when a round of changes of track leaves no decoded file there, as the check of the part files and the limit of the files would then say nothing.

### The decoder cache of the run

The spec asks the app for the folder (`wholeDecodesFolder`, `e2e/support/resources.ts`). On Linux and Windows it is in a folder of the run (`XDG_CACHE_HOME`, `TEMP` and `TMP`), on macOS in the temp folder of the user ([folders](../app/decoder-cache.md#folders)), which a run on a Mac shares with the installed app.

Symptom: `cacheFiles` was 0 in every round on macOS and 4 on Linux and Windows, and the run passed. Cause: the spec read the folder of the run and set `TMPDIR` to move the temp folder of the app there, which Chromium does not read on macOS: its temp folder is `MAC_CHROMIUM_TMPDIR`, else `NSTemporaryDirectory()` (`base/files/file_util_apple.mm`). How to check: `cacheFiles` in the log is above 0 on every system.

### Why the two are not mixed

Symptom: a listener added to the audio element on every change of track did not fail a soak whose rounds ended with the changes of output. Cause: a change of output replaces the audio context, which makes the audio elements again, so whatever had built up on them was gone before the numbers were taken. How to check: add `node.addEventListener('timeupdate', () => {})` to `activateNode` (`client/audio/context.ts`), build and run with `SOAK_ROUNDS=3`; `listeners` has to fail for the changes of track (+94 on 2026-11-28). What builds up over the changes of track and is dropped by a change of output must be sampled before one happens.

## The native engine

A second test of `soak.spec.ts` runs the same rounds with the engine setting on, writing to a file in real time ([native engine](../app/native-engine.md)). It builds the engine with cargo. Its rounds are its own:

- Changes of track: the same three albums, each track left after a seek. The mono albums after the stereo one open the output at another format.
- Changes of output: to Web Audio and back, then bit-perfect on and off. The file output has no devices, so a change of device is not covered.

A third test joins a station behind a track, `SOAK_ROUNDS` times: a Subsonic album and a station are liked, the online favourites play, the second track jumps to 8 s before its end, and the round waits for exactly one new connection to the station and its tone in the output (`e2e/support/favourites.ts`; a station is queued only through Favourites). The same numbers are taken, and the engine must stay one process. Checked on Linux on 2026-12-15 with 3 rounds: one engine, no growth, 73 open files. An earlier failure of this test was not the app: the round paused the station and `sampleAtRest` paused again, which finds no Pause button.

Beside the numbers of the app, the engine is read from the system (`engineProcesses`, `e2e/support/engine.ts`): there is one, its pid stays the same for the whole run, and its memory and, on Linux, its open files do not build up. On Linux on 2026-12-14 it stayed at about 6 MB and 75 files over 10 rounds of each kind.

## What is judged

Each kind of round is judged by itself. A number fails the run when the median of the last third of its rounds is over the median of the first third by more than its limit (`limits` in the spec, `scripts/tooling/soak-judge.ts`), so one high reading does not count: processes, active resources of the main process (its timers, sockets and child processes), open files of the main process (Linux only, from `/proc`), memory, DOM nodes, event listeners, open audio contexts and files of the decoder cache. The limits of the caches themselves are unit tested (`decoded-track.limits.test.ts`, `windowed-track.test.ts`, `source-download.test.ts`).

At most one in ten of the recordings may have a silence over 1 ms, and one in ten of the overlaps may be over 60 ms, as a loaded runner starves the audio thread now and then. The median overlap may not grow by more than 20 ms from the first third to the last.

## Memory that rises and then levels off

Symptom: the working set of the app rises by some 20 MB a round while the heaps, nodes, listeners and handles stay as they are. All of it is in the renderer of the player (`tabMb` in the log; the other `…Mb` numbers are the other kinds of process). Measured on Linux on 2026-11-28:

| What was repeated | Renderer of the player |
| --- | --- |
| output switches only, 60 of them | flat |
| changes of track only, rounds 0 to 11 | 284 MB to about 440 MB |
| changes of track only, rounds 12 to 25 | 427 to 445 MB, no rise |
| then critical memory pressure (CDP `Memory.simulatePressureNotification`) | about 40 MB given back |
| the whole run: 11 rounds of changes of track, then 11 of output | 356 MB to about 520 MB, then flat through the changes of output |

So the run of 25 rounds levelled off, which points to what Chromium keeps of the media it loaded; which cache it is was not found out, and the level differs between runs. Ten rounds end while it still rises, so the limit of `totalMb` leaves room for it (138 MB by thirds in the full run, which took 10 minutes). A leak that is smaller than that room is only seen by a longer run: set `SOAK_ROUNDS` to 25 and read `tabMb` of the changes of track from round 12 on.

## A main process heap that goes up and down

Symptom: `mainHeapMb` swings from round to round and falls back to its low point, and the run fails now and then on macOS with a rise over the limit: `36.2, 25.9, 25.1, 45.5, 43.2, 25.6, 48.4, 40.9, 37.7, 25.8` ([a run on 2026-12-15](https://github.com/Koeroesi86/tunelle/actions/runs/49644369010)).

Cause: the heap of the page was read after a garbage collection and that of the main process was not, so the reading held what was not collected yet. `memory()` (`e2e/perf/measure.ts`, which the perf scenarios use too) collects in both through the CDP `HeapProfiler.collectGarbage`, in the main process by a `node:inspector` session. To check: the `mainHeapMb` of the rounds in the log stays within a few MB.

## The three systems

The medians of the first and the last third of the rounds of changes of track, in MB, of [a run on 2026-11-28](https://github.com/Koeroesi86/tunelle/actions/runs/46152532290):

| System | All processes | Renderer of the player |
| --- | --- | --- |
| Linux | 1218 to 1352 | 479 to 616, flat from round 8 |
| macOS | 856 to 808 | 417 to 388 |
| Windows | 653 to 407 | 321 to 225 |

Only Linux rose. On Windows the memory falls over the first rounds and is level from about round 5, so the fall hides a leak: `totalMb` would have failed only on one of some 500 MB. A longer run, read from where it is level, shows a smaller one.

In the same run:

- On Linux the first change of output added a process (7 to 8, 112 MB of utility processes) and 2 open files, in the round that is not judged, and nothing more in the 10 after it. Which process it is was not found out.
- On macOS and on Windows the first judged recording had a silence over 1 ms (18.4 ms and 2.6 ms), and no later one had: both used the one in 10 that is allowed. One run does not say whether the runner or the app made them.

## What the test has to give back

The harness holds on to things too, which would read as a leak of the app:

- The audio probe keeps every window it heard: it only listens while a round reads it.
- A recorder worklet runs for as long as its `process` answers true: `stopRecording` ends it.
- The probe lets go of the tap of a closed context.
- A trace of Playwright of so long a run is off (`playwright.config.ts`).
