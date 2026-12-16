# The native engine against Chromium

How far the equalizer, the resampler and the spectrum of `native/engine/` are from what Chromium gives ([#839](https://github.com/Koeroesi86/tunelle/issues/839)). Measured on 2026-12-16 with the Electron of the repository, on Linux, by `npx tsx scripts/engine/compare-chromium.ts` (needs `cargo`; it builds the engine, opens Electron without a window and prints every number below). The reference samples are in the unit tests.

## Method

- **The engine:** `tunelle-engine --output file:<path> --rate <hz>` with `load`, `equalizer` and `play`. `--rate` is an option of the file sink only (a device that has only that rate): the engine converts to it as it does for a device. The file is interleaved `f32`.
- **Equalizer, whole files:** a 3 s sweep (20 Hz to 20 kHz, 0.5 and 0.4) and 4 s of music (ten notes with a slow tremolo, noise) as 32 bit float WAV, at 44.1, 48, 96 and 192 kHz. Chromium: `OfflineAudioContext` at the rate of the file, `AudioBufferSourceNode`, ten `BiquadFilterNode`s with the bass preset. The reference is cut at ±1.0 like the engine (a boost goes over full scale in Chromium, which nothing cuts offline).
- **Levels:** a capture from Chromium has gaps, which lower a level that is taken over one long window, so a level is the median of 0.1 s windows. The first measurement did not do that and read -5.8 dB at 10 kHz from 48 to 96 kHz, where Chromium loses nothing.
- **Resampler:** a tone of 0.5 (2 s) through an `<audio>` element and a `MediaElementAudioSourceNode` of an `AudioContext` at the rate to convert to, as the app plays. Not through an `AudioBufferSourceNode`: that interpolates linearly, and loses 5 dB at 18 kHz from 44.1 to 48 kHz, so it says nothing about the app. The media element has an unknown delay, so tones are compared by level, not sample by sample.
- **Spectrum:** seven tones of 0.08 for 2 s; the 60th read of an `AnalyserNode` (2048, 0.8) after `suspend` points of 128 frames, against the 60th `spectrum` of the engine.

## Equalizer

Same rate in and out, so nothing resamples (largest difference, SNR of the whole file, bass preset):

| Rate | Sweep | Music |
| --- | --- | --- |
| 44.1 kHz | -82.5 dBFS, 95.4 dB | -101.5 dBFS, 95.9 dB |
| 48 kHz | -83.3 dBFS, 94.2 dB | -102.8 dBFS, 95.0 dB |
| 96 kHz | -70.0 dBFS, 83.2 dB | -91.9 dBFS, 85.9 dB |
| 192 kHz | -54.9 dBFS, 69.2 dB | -80.2 dBFS, 76.5 dB |

A flat equalizer and the volume are bit exact (the difference is 0). The difference grows with the rate and is over -100 dB for all but the music at 44.1 and 48 kHz. It is the noise of Chromium, not of the engine: the nodes round the output of every band to `f32`, and the poles of the 70 Hz shelf lie closer to 1 the higher the rate is. A model of the chain in double precision differs from Chromium by -57.6 dBFS at 192 kHz, with `f32` after every band by -81.1 dBFS (-96.5 dBFS at 48 kHz). The engine keeps double precision between the bands (`f32` only at the end), which is closer to the filter that the specification describes, so it is **not changed** to copy the rounding. The unit tests of `effects.rs` hold impulses at 44.1, 48 and 96 kHz from Chromium (tolerance 1e-4).

## Resampler

Level of the tone, or of its alias, after the conversion, in dB of the input (the media element of Chromium, then the engine):

| From to | Tone | Chromium | Engine |
| --- | --- | --- | --- |
| 44.1 to 48 kHz | 18 kHz | -0.0 | 0.0 |
| | 20 kHz | -3.5 | 0.0 |
| | 21 kHz | -17.5 | -7.3 |
| 96 to 44.1 kHz | 20 kHz | -4.7 | 0.0 |
| | 22 kHz | -19.3 | -82.8 |
| | 23 kHz (alias at 21.1 kHz) | -33.7 | -91.9 |
| | 30 kHz (alias at 14.1 kHz) | -98.5 | -118.6 |
| 48 to 96 kHz | 10 kHz | 0.0 | 0.0 |
| | 20 kHz | 0.0 | 0.0 |
| | 23.5 kHz | -36.1 | -41.7 |
| 192 to 48 kHz | 20 kHz | -2.3 | 0.0 |
| | 40 kHz (alias at 8 kHz) | -82.9 | -110.0 |

The engine is flat up to its cut (95 % of the lower Nyquist frequency, 20.9 kHz at 44.1 kHz) and holds back what is over it by more than 80 dB. Chromium loses 2 to 5 dB at 20 kHz when it converts down or from 44.1 kHz, and lets an alias of what is just over 22.05 kHz through at -34 dB. The sound of the engine is the closer to the original, so it is **not changed**. A sample by sample difference of two filters that are not the same is not a measure, so none is given. The unit test `is_flat_in_the_band_and_holds_back_what_is_over_it` of `convert.rs` keeps these values.

## Spectrum

The bytes of 1024 bins at 44.1, 48 and 96 kHz: the largest difference is 2, 4 and 13 steps (a step is 0.27 dB), in 4, 13 and 12 bins of 1024, the mean 0.006, 0.017 and 0.078. The peak is 234 in both. The difference lies in the skirts of the tones, where the window of Chromium ends a render quantum (128 frames) away from that of the engine, so a tone that is not at a bin differs by a little. Not changed. `gives_the_bytes_of_chromium_within_a_few_steps` of `spectrum.rs` holds seven peaks and one skirt value of Chromium at 48 kHz to 4 steps.

## Channels

The mix to two channels ([#840](https://github.com/Koeroesi86/tunelle/issues/840)), measured on 2026-12-16 at 48 kHz. Each channel of a 32 bit float WAV (written by ffmpeg with the named layout) had a tone of its own, 0.1 loud; the level of each tone in the left and right output is its share. Chromium: an `<audio>` element and a `MediaElementAudioSourceNode` into a node with `channelCount = 2` and `channelCountMode = 'explicit'`, as the input of the app's graph, captured with a `ScriptProcessorNode`. Read the median of short windows: the capture has gaps, which lower a level taken over a long one.

| Layout | Chromium | Engine |
| --- | --- | --- |
| quad, 5.1 | as the specification | the same |
| 3.0, 5.0, 6.1, 7.1 | the first two channels as they are, all others dropped | centre at 0.707 in both, surrounds mixed in ([levels](native-engine.md#channels-and-rate)) |

So a file of 3, 5, 7 or 8 channels has more in it on the engine than on the audio elements, and can be louder; what passes full scale is cut. The engine is **not changed** to copy Chromium, which loses the centre. The levels are those of the specification and are not scaled down, so quad and 5.1 sound the same with both.

The engine goes by the number of channels only: 2.1 is mixed as 3.0 (the low frequency channel as the centre) and 4.0 as quad. Neither was measured.
