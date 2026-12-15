# Supported formats

The library scan keeps the files whose extension is in `supportedFormats` of `electron/utils/is-supported.ts`: `flac`, `mp3`, `wav`, `aac`, `ogg` (also `oga`), `opus`, the MP4 family (`m4a`, `m4b`, `m4r`), `mp2`, `ape`, `wv`, `aif`, `aiff`, `aifc`, `dsf`, `dff`, `wma`, `asf`, `mka`, `weba`, `w64`, `caf`, and the ones that only ffmpeg reads: `ac3`, `eac3`, `dts`, `amr`, `tta`, `tak`, `mpc` and `3gp` ([probed formats](probed-formats.md)).

Chromium gets only WAV: every track is decoded by an ffmpeg before it is served ([the decoder proxy](decoder-proxy.md)). The bundled one decodes most of these formats, and the rest need the user's own ffmpeg or, in a Flatpak, the runtime's ([the custom ffmpeg](custom-ffmpeg.md)). The list is what the player can play, so a file the player cannot open is not in the library.

Not in the list:

- `wmv` and `wvp` (`ape`, `wv`, `aif`, `aiff`, `aifc`, `dsf`, `dff`, `wma` and `asf` are [decoded](decoded-formats.md)). They were taken out when Chromium decoded the files itself and failed on them, and no decoder path was added. Decided for each (#836):
  - `wvp` is the correction file of a hybrid WavPack, which holds no audio of its own and plays only with its `.wv`: it stays out for good.
  - `wmv` is a video container; the audio of an ASF file is already played as `.asf` and `.wma`, so it stays out like `mp4` and `ogv`.
  - `m2a` is MPEG audio layer 2, which the bundled ffmpeg decodes as `.mp2`: it is in the list since, with the `mp3` demuxer and the fixture `e2e/fixtures/m2a/` (the stream of the `.mp2` ones, tags and length read, decoded to its tone by `decoded-track.integration.test.ts`) ([decoded formats](decoded-formats.md)).
- `m4p` (protected by FairPlay, which can not be decrypted), `ogx` (Ogg that may hold Speex or Theora; a Speex one plays as `.spx` or in an `.ogg`) and the video containers `mp4`, `m4v` and `ogv`, which hold films and clips, not music (this is an audio player). `3gp` is in the list for the voice recordings of phones ([probed formats](probed-formats.md)).
- Theora (video) in a container that has a supported extension (`.m4a`, `.ogg`) is not decoded. It is told apart by the `codec` read from the file (`isSupportedCodec`), so the scan does not store it as a track, and a rescan removes one that an earlier version stored. Speex is decoded since ([decoded formats](decoded-formats.md)).
- A file that was read and does not play is written to `unplayable_files` (`migrations/025-add-unplayable-files.sql`) with its modification time, size and codec: a scan skips it while its stat is the same, as it does a stored track, so a folder of such files is not read at each scan. A mark whose codec plays since (it left `unsupportedCodecs`) is ignored, so a later app reads the file again. The mark of a file that changed and plays is deleted; the marks below a folder go with the folder (`deleteTracksInside`); the mark of a file that was deleted stays, which harms nothing, as the path is its key.

A track of a format or codec that left the list is removed from the library by the next rescan (`removeMissingTracks` in `electron/library/scan/rescan-library.ts`), together with the tracks whose file is gone. The file itself is not touched.

Before a format is added, check that its tags and length can be read (`music-metadata`, or ffprobe as for the [probed formats](probed-formats.md)), that its demuxer is in `ffmpeg-safety.ts` and `extensionDemuxers`, and which decoder plays it in each build.

AAC (in `.m4a`, `.m4b`, `.m4r`, `.aac`, `.3gp`, Matroska or CAF) is not in the bundled ffmpeg: it plays with the user's own ffmpeg or, in the Flatpak, the runtime's (the base runtime has the decoder, `codecs-extra` is not needed for it). ALAC in the same MP4 files is bundled. AAC tracks stay in the library when no decoder plays them: they are marked and not removed ([tracks without a decoder](custom-ffmpeg.md#tracks-without-a-decoder)).

More: [formats the bundled ffmpeg decodes](decoded-formats.md).
