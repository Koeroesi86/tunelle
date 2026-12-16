# Lossy codecs in the windowed decode

Which lossy codecs are decoded in [windows](decoder-windowed.md) and which are not ([#834](https://github.com/Koeroesi86/tunelle/issues/834)). A window needs two things: the exact number of frames before anything is decoded (the WAV header and its size), and a seek (`-ss`) that gives the samples of the whole decode.

## Measured

A 5 minute stereo file (tone and noise, 44.1 kHz; Opus 48 kHz) of each codec, ffmpeg 8.1 on Linux, the file on a local disk. `frames` is what the whole decode gave, `ffprobe` is what `duration_ts` says in the unit that the rule below uses.

| codec | file | `ffprobe` | frames | exact length | seek |
| --- | --- | --- | --- | --- | --- |
| MP3 with a LAME or Info header | 6.9 MiB | 4233600000 ticks of 1/14112000 | 13230000 | `ticks / (14112000 / rate)` | exact, first 1100 to 2800 frames differ |
| MP3 without it | 6.9 MiB | 4234198584 ticks | 13231872 | no, a guess from the size, 2 frames off | exact |
| Opus in Ogg | 2.5 MiB | 14400312 of 1/48000 | 14400000 | `duration_ts - initial_padding` (the pre-skip, 312) | exact, up to 10000 frames (0.21 s) differ |
| Vorbis in Ogg | 2.8 MiB | 13230000 of 1/44100 | 13230000 | `duration_ts`, as for the lossless codecs | exact |
| AC-3 | 6.9 MiB | 27002250 of 1/90000 | 13231104 | no, not a whole number of frames of 1536 | no, 98 to 1466 frames off |
| WMA | 4.9 MiB | 300000 of 1/1000 | 13228032 | no, milliseconds | no, up to 2626 frames off |

The decode of the whole 5 minutes took 0.2 to 0.4 s from a local disk, and a seek to the middle with 1 s of samples 0.03 s, for every codec. The first play of a lossy track waits only as long as its source is slow to read (a network drive, a sleeping disk), but its WAV of 101 to 110 MiB in the cache is what the windows save: they hold the reach ahead of the read in memory and write nothing.

### A slow source

Simulated, not on a slow drive: each file was fed to ffmpeg through a pipe at 2 MB/s (2026-12-16, ffmpeg 8.1). The first second of audio was out after 0.02 s for every codec. A whole decode takes as long as the file takes to arrive: MP3 (6.9 MiB) 3.6 s, Opus (5.2 MiB) 2.7 s, Vorbis (5.1 MiB) 2.7 s, AC-3 (6.9 MiB) 3.6 s, WMA (9.9 MiB) 5.2 s. That is the wait of the first play that AC-3 and WMA keep.

## What is decoded in windows

- **Vorbis and Opus in Ogg**, and **MP3 with a gapless header**: `probe-audio.ts` (`exactFrames`) gives the length. A time base other than the one above (Opus or Vorbis in Matroska or WebM: 1/1000) rules the windows out, and the whole decode runs.
- MP3 is exact when its first timestamp is after 0: ffmpeg takes the delay of the encoder from the LAME tag then, and the length from its frame count. A file without that tag has a length that is guessed from its size, which is off by a frame or two, so it takes the whole decode.
- **AC-3 and WMA** take the whole decode: no exact length, and a seek that lands a few hundred frames from where it was asked, so a window would not hold the samples of the file.

## The run-up

The first frames after a seek differ from the whole decode (MP3 bit reservoir, the overlap of the blocks, the pre-roll of Opus), by up to 0.2 s in the measurement. A window of MP3, Opus or Vorbis starts `runUpSeconds` (0.5 s, `decode-policy.ts`) before the frame that was asked for and drops those bytes, so the bytes of a window equal the whole decode from the first byte on. `windowed-track.integration.test.ts` compares the bytes from several offsets with one run of ffmpeg for each of the three.

## More than two channels

A WAV of more than two channels says which speaker each channel is, so the header of the windows is the `WAVE_FORMAT_EXTENSIBLE` one that ffmpeg writes for the whole decode, with the mask of the layout that `ffprobe` names (`channelMasks` in `probe-audio.ts`). A track whose layout is not named there, or not at all, takes the whole decode. `windowed-track.integration.test.ts` compares a 5.1 FLAC with a whole decode; other layouts were not decoded in a test.

## Not done

- ALAC in CAF stays with the whole decode: `ffprobe` says 264600 frames of the CAF fixture where the decode gives 262960 (see [the windowed decode](decoder-windowed.md)).
