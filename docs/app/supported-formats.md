# Supported formats

The library scan keeps the files whose extension is in `supportedFormats` of `electron/utils/is-supported.ts`: `flac`, `mp3`, `wav`, `aac`, `ogg` (also `oga`), `opus`, the MP4 family (`m4a`, `m4b`, `m4r`), `mp2`, `ape`, `wv`, `aif`, `aiff`, `aifc`, `dsf`, `dff`, `wma`, `asf`, `mka`, `weba`, `w64`, `caf`, and the ones that only ffmpeg reads: `ac3`, `eac3`, `dts`, `amr`, `tta`, `tak`, `mpc` and `3gp` ([probed formats](probed-formats.md)).

Chromium gets only WAV: every track is decoded by an ffmpeg before it is served ([the decoder proxy](decoder-proxy.md)). The bundled one decodes most of these formats, and the rest need the user's own ffmpeg or, in a Flatpak, the runtime's ([the custom ffmpeg](custom-ffmpeg.md)). The list is what the player can play, so a file the player cannot open is not in the library.

Not in the list:

- `wmv`, `m2a` and `wvp` (`ape`, `wv`, `aif`, `aiff`, `aifc`, `dsf`, `dff`, `wma` and `asf` are [decoded](decoded-formats.md)). They were taken out when Chromium decoded the files itself and failed on them, and no decoder path was added for them.
- `m4p` (protected by FairPlay, which can not be decrypted), `ogx` (Ogg that may hold Speex or Theora) and the video containers `mp4`, `m4v` and `ogv`, which hold films and clips, not music (this is an audio player). `3gp` is in the list for the voice recordings of phones ([probed formats](probed-formats.md)).
- Speex and Theora (video) in a container that has a supported extension (`.m4a`, `.ogg`) are not decoded. They are told apart by the `codec` read from the file (`isSupportedCodec`), so the scan does not store them, and a rescan removes one that an earlier version stored. A folder with such files is read again by each scan of that folder, as nothing is stored to tell that the file is unchanged.

A track of a format or codec that left the list is removed from the library by the next rescan (`removeMissingTracks` in `electron/library/scan/rescan-library.ts`), together with the tracks whose file is gone. The file itself is not touched.

Before a format is added, check that its tags and length can be read (`music-metadata`, or ffprobe as for the [probed formats](probed-formats.md)), that its demuxer is in `ffmpeg-safety.ts` and `extensionDemuxers`, and which decoder plays it in each build.

AAC (in `.m4a`, `.m4b`, `.m4r`, `.aac`, `.3gp`, Matroska or CAF) is not in the bundled ffmpeg: it plays with the user's own ffmpeg or, in the Flatpak, the runtime's (the base runtime has the decoder, `codecs-extra` is not needed for it). ALAC in the same MP4 files is bundled. AAC tracks stay in the library when no decoder plays them: they are marked and not removed ([tracks without a decoder](custom-ffmpeg.md#tracks-without-a-decoder)).

More: [formats the bundled ffmpeg decodes](decoded-formats.md).
