# DTS, TrueHD, AMR, TTA, TAK and Musepack

DTS, TrueHD and AMR are in no bundled build ([patents](../development/ffmpeg-patents.md)), so they play with a custom ffmpeg or the Flatpak runtime's `codecs-extra`, and a track is marked unplayable without one (see [tracks without a decoder](custom-ffmpeg.md#tracks-without-a-decoder)). The other formats are in [decoded-formats.md](decoded-formats.md).

| Codec | Name in the library | Decoder | Where it is read | Output |
|---|---|---|---|---|
| DTS | `DTS` | `dca` | `.mka` (`music-metadata` says `DTS`) and raw `.dts` (ffprobe) | floats |
| Dolby TrueHD | `TRUEHD` | `truehd` | `.mka` (`music-metadata` says `TRUEHD`) | integers, 24 bit |
| AMR-NB, AMR-WB | `AMR-NB`, `AMR-WB` | `amrnb`, `amrwb` | raw `.amr` (ffprobe says `amr_nb`, `amr_wb`) | floats |
| TTA (True Audio) | `TTA` | `tta` | `.tta` (ffprobe, with tags) | integers, lossless; the bundled build has the decoder and the demuxer |
| TAK | `TAK` | `tak` | `.tak` (ffprobe, with tags) | integers, lossless; the bundled build has the decoder and the demuxer |
| Musepack | `MUSEPACK` | `mpc7`, `mpc8` | `.mpc` (ffprobe says `mpc7` or `mpc8`, with tags) | floats, lossy; the bundled build has both decoders and the demuxers |

- Raw `.dts` and `.amr` files are read with ffprobe (`probeTrack`, `read-probed-file.ts`) in the main process, as `music-metadata` refuses them. ffprobe also gives the tags (title, artist, album artist, album, year, track, disc, genre; `readProbedFile`) and the depth, which the raw AC-3, DTS and AMR files do not have. The `dts` and `amr` demuxers are in the list of `ffmpeg-safety.ts`. The bundled build has no demuxer for them, so a new raw file is stored only when a custom ffmpeg or the runtime reads it.
- `.dts`, `.amr`, `.tta`, `.tak` and `.mpc` are in `supportedFormats` but not in `fileAssociations` (`unassociatedFormats`), as the user associates them in the system.
- None of them is progressive: the frame count is not verified, so the WAV is served when the decode ends.
- Not read: raw `.thd` and `.mlp` (ffprobe gives no length of them), AMR in `.3gp` or `.mka`, MLP in Matroska (named `MATROSKA-MLP`) and DTS-HD in other containers.
- What was tried: a TTA file with tags from the `tta` encoder, read by ffprobe (codec, 44100 Hz, 16 bit, length and tags). DTS and TrueHD files from the `dca` and `truehd` encoders of ffmpeg 8 (`.dts`, `.mka`), read by `music-metadata` and ffprobe; the AMR file was written by hand (header and silent frames), as no encoder is at hand, and ffprobe reads it as `amr_nb`, 8000 Hz.
