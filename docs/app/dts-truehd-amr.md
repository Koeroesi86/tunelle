# DTS, TrueHD and AMR

These codecs are in no bundled build ([patents](../development/ffmpeg-patents.md)), so they play with a custom ffmpeg or the Flatpak runtime's `codecs-extra`, and a track is marked unplayable without one (see [tracks without a decoder](custom-ffmpeg.md#tracks-without-a-decoder)). The other formats are in [decoded-formats.md](decoded-formats.md).

| Codec | Name in the library | Decoder | Where it is read | Output |
|---|---|---|---|---|
| DTS | `DTS` | `dca` | `.mka` (`music-metadata` says `DTS`) and raw `.dts` (ffprobe) | floats |
| Dolby TrueHD | `TRUEHD` | `truehd` | `.mka` (`music-metadata` says `TRUEHD`) | integers, 24 bit |
| AMR-NB, AMR-WB | `AMR-NB`, `AMR-WB` | `amrnb`, `amrwb` | raw `.amr` (ffprobe says `amr_nb`, `amr_wb`) | floats |

- Raw `.dts` and `.amr` files are read with ffprobe (`probeTrack`, `read-probed-file.ts`) in the main process, as `music-metadata` refuses them; they have no tags. The `dts` and `amr` demuxers are in the list of `ffmpeg-safety.ts`. The bundled build has no demuxer for them, so a new raw file is stored only when a custom ffmpeg or the runtime reads it.
- `.dts` and `.amr` are in `supportedFormats` but not in `fileAssociations` (`unassociatedFormats`), as the user associates them in the system.
- None of them is progressive: the frame count is not verified, so the WAV is served when the decode ends.
- Not read: raw `.thd` and `.mlp` (ffprobe gives no length of them), AMR in `.3gp` or `.mka`, MLP in Matroska (named `MATROSKA-MLP`) and DTS-HD in other containers.
- What was tried: DTS and TrueHD files from the `dca` and `truehd` encoders of ffmpeg 8 (`.dts`, `.mka`), read by `music-metadata` and ffprobe; the AMR file was written by hand (header and silent frames), as no encoder is at hand, and ffprobe reads it as `amr_nb`, 8000 Hz.
