# Custom FFmpeg binary support (PR 1)

Part of [#656](https://github.com/Koeroesi86/tunelle/issues/656): the ability to use a custom ffmpeg binary instead of the bundled one. This feature implements **Sections 1–4** only: settings, probe, selection/fallback tracking, and AAC support through the selection mechanism.

## What is this for?

Tunelle ships with a bundled FFmpeg built from a specific source tarball that includes only certain demuxers, decoders, protocols, and muxers (see [ffmpeg-build.md](../development/ffmpeg-build.md)). This means:

- Some formats may not play if their decoder is missing from the bundled build
- The Flatpak build ships even fewer codecs by default  
- Users who have a full FFmpeg installation with more capabilities can benefit from it

This feature allows you to choose your own FFmpeg binary, which Tunelle will use for decoding. When enabled, playback goes through your custom binary instead of Chromium's built-in decoders.

## How it works

### 1. Settings file

Custom FFmpeg settings are stored in a separate JSON file (following the pattern of `update-preference.json`):

```
~/.config/Tunelle/custom-ffmpeg.json
```

The file contains:
- `path`: The selected binary path (undefined when none is set)
- `flatpakRuntimeCodecs`: Whether to use Flatpak runtime codecs (default: false)

### 2. Binary selection

To select a custom FFmpeg:
1. Open Settings → FFmpeg tab
2. Click "Select Custom FFmpeg" 
3. Choose an executable on your system
4. The app probes it for version and capabilities

The binary must be at least **FFmpeg 6.1** (libavcodec ≥ 60) to be usable.

### 3. Probe requirements

When selected, the binary is probed with:
- `ffmpeg -version` → checks minimum version requirement  
- `ffmpeg -decoders` → lists all available decoders
- `ffmpeg -demuxers` → lists all available demuxers (future work)

If a binary fails any check:
- It's **not used at all**
- The bundled decoder takes over what it supports
- Unsupported formats fail instead of playing via Chromium

### 4. Fallback and failure tracking

The app tracks in `~/.config/Tunelle/custom-ffmpeg-fallback.json`:
- **Failures**: when a track fails to decode (missing decoder, damaged file)
- **Fallbacks**: when one decoder falls back to another

This data is shown in settings and can be cleared if needed.

### 5. Safety measures

1. **User-controlled only** - the path comes from your file dialog choice, never from downloads or tags
2. **Protocol limits** - ffmpeg runs with `-protocol_whitelist=file,pipe` so it can't access network or other files  
3. **Demuxer filtering** - you control what demuxers are available based on what your FFmpeg reports

## What formats work?

The supported formats depend on:

1. **Your FFmpeg's decoders** - what `-decoders` lists
2. **Chromium's built-in support** - for formats like MP3 that both support (the bundled build has MP3 excluded from Flatpak)

### Formats the bundled FFmpeg handles

- FLAC, Vorbis, ALAC, WavPack, AIFF, DSD, DST, WMA, WAV, CAF
- These play through ffmpeg before being served as PCM to Chromium

### Formats your custom FFmpeg can add

When you select a custom binary:

1. **Decoders it reports** - any decoder in its `-decoders` list that Tunelle needs
2. **Formats from container metadata** - Matroska, WebM, CAF with various codecs  
3. **E-AC-3, WMA Pro, etc.** - if your FFmpeg has these decoders

## Testing and validation

The app validates:
- Version parsing from `-version` output  
- Decoder list from `-decoders`
- Minimum version requirement (6.1+)

A binary that fails any check is not used - playback falls back to whatever other decoder can handle it, or fails if nothing works.

## Future work (not in PR 1)

These are planned for subsequent PRs:
- **Section 2**: Full Flatpak support (runtime codecs, static binaries, host paths)
- **Section 3**: Unplayable tracks and removal of Chromium decoding for AAC `.m4a`, `.aac` files  
- **Section 4**: New formats in Matroska/WebM/CAF containers (E-AC-3, AC-3, TrueHD, etc.)

## Files implemented

### Services
- `electron/services/custom-ffmpeg-settings.ts` - Settings read/save with Zod validation
- `electron/services/custom-ffmpeg-probe.ts` - Binary probing and capability checking  
- `electron/services/custom-ffmpeg-fallback.ts` - Failure/fallback tracking
- `electron/services/custom-ffmpeg-dialog.ts` - Dialog for selecting binaries (stub)
- `electron/services/custom-ffmpeg-manager.ts` - Manager singleton

### Protocols
- `electron/protocols/ffmpeg-program.ts` - Updated to use custom binary when set

### Integration
- `index.ts` - Loads and saves settings on startup  
- `client/redux/types.ts` - Added action types for UI integration  

## Related documentation

- [docs/app/custom-ffmpeg.md](./custom-ffmpeg.md) - This page (user-facing docs will be updated here)
- [docs/development/ffmpeg-build.md](../development/ffmpeg-build.md) - The bundled FFmpeg build details  
- [docs/development/ffmpeg-patents.md](../development/ffmpeg-patents.md) - Patent status of codecs
