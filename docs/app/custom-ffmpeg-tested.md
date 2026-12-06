# What the custom ffmpeg was tested with

What is checked of a binary of the user, and what is not. How the binary is chosen and used: [custom-ffmpeg.md](custom-ffmpeg.md).

## Binaries

| Binary | Version | Checked |
| --- | --- | --- |
| Bundled build (`npm run ffmpeg`) | 9.0.2 | all tests; the reference of the samples |
| `ffmpeg` of Fedora 45, as `TUNELLE_FFMPEG` | 8.1.4 | below, 2026-12-06 |
| Ubuntu 24.04 `ffmpeg` (the minimum) | 6.1 | the `distro-ffmpeg` job of `test.yml` ([ci.md](../development/ci.md)); it first ran in the pull request that added it, and a result is not recorded here |
| Flatpak runtime `ffmpeg` | 7.1 | not yet, no real Flatpak run |
| macOS and Windows builds of ffmpeg | none | not yet |

## What ran with the ffmpeg 8.1.4 of the system

With `FLATPAK_ID` empty and `TUNELLE_FFMPEG=/usr/bin/ffmpeg`, the integration tests `decoded-track` (27), `bit-exact` (34) and `stream-decode` (29) pass. The decoding of the 55 files of `e2e/fixtures/` (without `noise/`) with `-f null` by that binary alone ends with no error: FLAC, ALAC, Vorbis, Opus, MP3, MP2, AC-3, AAC, WAV (also float, ADPCM, IMA, RF64 and Wave64), CAF, AIFF, APE, WavPack (also DSD), DSD (DSF and DFF), DST, WMA, Matroska FLAC and Shorten.

**Symptom to know:** those tests also pass when the binary of the user fails, as the bundled one then decodes the track (a `fallback` record in `custom-ffmpeg.json` shows it). The direct decoding above is what shows the binary itself.

## Not checked

- Musepack, TAK and WMA voice have no encoder, so no sample is committed; the decoders `mpc7`, `mpc8`, `tak` and `wmavoice` are in the 8.1.4 build, and nothing decoded with them here.
- TTA, DTS, TrueHD and AMR are read with ffprobe and decoded in tests of the code, not with a sample of a binary of the user.
- The bundled build has no `aac`; AAC plays only with a binary that has it, and the 8.1.4 one does.
- No test ran on macOS or Windows with a binary of the user.

To check another binary: `FLATPAK_ID= TUNELLE_FFMPEG=<path> npx vitest run --project integration electron/protocols/decoded-track.integration` and decode the fixtures with it alone as above.
