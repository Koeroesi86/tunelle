# Bit-exact output

Whether the samples of a lossless file reach the destination of the [audio graph](audio-context.md) as they are in the file.

## When they can

- Loudness leveling is off. It is on by default.
- The volume is full. It starts at 50%.
- The equalizer is flat.
- The output runs at the sample rate of the file. At another rate the sound is resampled.
- The file is mono or stereo. More channels are mixed to two.

## What arrives

Measured on Linux at 44.1 kHz with one second of noise in each channel, with the settings above: every sample of a 16 or 24 bit file arrives as `sample / 2^(depth - 1)`, in both channels.

Every lossless file, WAV and FLAC included, goes through the [app decoder](decoded-formats.md), which [writes integer audio of up to 24 bit as 24 bit](decoder-formats.md#depth-and-float-samples).

What the sound server or the device makes of the values after the graph was not measured.

## Why 16 bit is written as 24 bit

- **Symptom** ([#641](https://github.com/Koeroesi86/tunelle/issues/641)): with a 16 bit WAV from the decoder, about half of the samples differed, by at most 1/32768, while 24 bit files arrived exactly. WAV, FLAC and ALAC gave the same.
- **Cause:** a 16 bit sample below zero arrived as `sample / 32768`, and one above zero as `Math.fround(sample * Math.fround(1 / 32767))`: one factor on each side of zero. This is most likely how Chromium turns 16 bit integers into floating point; it was concluded from the numbers, its source was not read.
- **Fix:** `toEncoder` writes `pcm_s24le`. A 16 bit sample as 24 bit is `sample * 256`, which arrives as `sample / 32768`. This covers files, server tracks and radio stations that are decoded.

## The test

`e2e/functional/bit-exact.spec.ts` plays 16 and 24 bit FLAC noise from `e2e/fixtures/noise/`, records both channels at the destination and compares every sample with the value above.

- The rate of the output differs between machines, so the spec takes the files of that rate: 44.1 or 48 kHz. At another rate it fails and names it; such a machine needs files in `scripts/tooling/noise-fixtures.ts`.
- The recording starts before the file does, and the start of the file is found in it by its first 64 frames, to within 0.001.
- A first file at another rate is played before the recording, since there is no audio context to record before something plays.
- Only FLAC is in the spec. [The integration test](../development/integration-tests.md) compares what the decoder gives for every lossless format.

## When it fails

- **About half of the 16 bit samples differ, by at most 1/32768:** the decoder wrote them as 16 bit again (see above).
- **Nearly all samples differ:** something changes the level or the rate: leveling, the volume, a filter or a resample.
- **The file is not found in the recording:** nothing played, it was resampled, or its start was lost. A checkout without `.cache/ffmpeg` plays nothing, since [the scan needs ffprobe](../development/ffmpeg-build.md).
