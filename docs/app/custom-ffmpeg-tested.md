# What the custom ffmpeg was tested with

What is checked of a binary of the user, and what is not. How the binary is chosen and used: [custom-ffmpeg.md](custom-ffmpeg.md).

## Binaries

| Binary | Version | Checked |
| --- | --- | --- |
| Bundled build (`npm run ffmpeg`) | 9.0.2 | all tests; the reference of the samples |
| `ffmpeg` of Fedora 45, as `TUNELLE_FFMPEG` | 8.1.4 | below, 2026-12-06 |
| Ubuntu 24.04 `ffmpeg` (the minimum) | 6.1 | the `distro-ffmpeg` job of `test.yml` ([ci.md](../development/ci.md)); passed on `master` (the job `Custom ffmpeg of Ubuntu 24.04`, commits `188663f6` and `3b5467ea`, 2026-12-07) |
| Flatpak runtime `ffmpeg` | 7.1 | not yet, no real Flatpak run |
| macOS and Windows builds of ffmpeg | none | not yet |

## What ran with the ffmpeg 8.1.4 of the system

With `FLATPAK_ID` empty and `TUNELLE_FFMPEG=/usr/bin/ffmpeg`, the integration tests `decoded-track` (27), `bit-exact` (34) and `stream-decode` (29) pass. The decoding of the 55 files of `e2e/fixtures/` (without `noise/`) with `-f null` by that binary alone ends with no error: FLAC, ALAC, Vorbis, Opus, MP3, MP2, AC-3, AAC, WAV (also float, ADPCM, IMA, RF64 and Wave64), CAF, AIFF, APE, WavPack (also DSD), DSD (DSF and DFF), DST, WMA, Matroska FLAC and Shorten.

**Symptom to know:** those tests would also pass when the binary of the user fails, as the bundled one then decodes the track with the same samples. `decoded-track` and `bit-exact` therefore end with `expectNoFallbacks()` (`electron/test-ffmpeg-records.ts`): the records of `custom-ffmpeg.json` must be empty, so a run with `TUNELLE_FFMPEG` fails when any track went on to another binary. With a binary that exits with an error the 34 tests of `bit-exact` pass and the run fails on it. The direct decoding above shows the binary itself, for the formats that have a sample.

## The WAV header of a float output

**Symptom:** with the ffmpeg of Ubuntu 24.04, `decoded-loudness`, `decoded-track` and `stream-decode` failed: 32 bit output was not float (`[4, false]`), the tone share was about 0.81 and the loudness about -6 instead of -21.75.

**Cause (inferred from the failures):** a float WAV can have the extensible format `0xFFFE` instead of `3`, with the `3` in the subformat, and `electron/test-wav.ts` read only the first, so it took the samples for integers. The 8.1.4 build writes `0xFFFE` at 96 kHz and `3` at 44.1 kHz.

**Check:** the format tag is the two bytes at the start of the `fmt ` chunk, the subformat those 24 bytes further.

## Not checked

- Musepack, TAK and WMA voice have no encoder, so no sample is committed; the decoders `mpc7`, `mpc8`, `tak` and `wmavoice` are in the 8.1.4 build, and nothing decoded with them here.
- TTA, DTS, TrueHD and AMR are read with ffprobe and decoded in tests of the code, not with a sample of a binary of the user.
- The bundled build has no `aac`; AAC plays only with a binary that has it, and the 8.1.4 one does.
- No test ran on macOS or Windows with a binary of the user.

To check another binary: `FLATPAK_ID= TUNELLE_FFMPEG=<path> npx vitest run --project integration electron/protocols/decoded-track.integration` and decode the fixtures with it alone as above.
