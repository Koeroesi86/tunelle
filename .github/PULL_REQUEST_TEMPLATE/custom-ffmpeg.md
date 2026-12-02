# Custom FFmpeg Support - PR 1 (Sections 1–2)

This pull request implements the first part of [#656](https://github.com/Koeroesi86/tunelle/issues/656): custom FFmpeg binary support with settings, probing, selection/fallback tracking.

## Summary

Users can now choose their own FFmpeg binary to use instead of the bundled one. This allows playback of formats that aren't supported by the limited bundled build (especially useful for Flatpak users and those missing specific codecs).

### What's included in this PR:
- ✅ Setting UI action types for custom FFmpeg binary selection  
- ✅ Binary probing with version/capability checks  
- ✅ Fallback and failure tracking  
- ✅ AAC support through the selection mechanism  
- ⚠️ **Flatpak support is NOT included** (that's Section 2, planned for future PR)

### What's NOT in this PR:
- ❌ Full Flatpak runtime codec support (Section 7)  
- ❌ Removal of Chromium decoding fallback (Section 3)  
- ❌ New format support beyond what user's FFmpeg reports (Section 6)  

## Files Added

1. **`electron/services/custom-ffmpeg-settings.ts`** - Settings storage with Zod validation
2. **`electron/services/custom-ffmpeg-probe.ts`** - Binary probing and capability checking  
3. **`electron/services/custom-ffmpeg-fallback.ts`** - Failure/fallback tracking and statistics  
4. **`electron/protocols/ffmpeg-program.ts`** - Updated to use custom binary when set (with fallback to bundled)

## Files Modified

1. **`index.ts`** - Loads/saves custom FFmpeg settings on startup
2. **`client/redux/types.ts`** - Added action types for UI integration

## New Documentation

1. **`docs/app/custom-ffmpeg.md`** - User-facing documentation explaining the feature  
2. **`.github/PULL_REQUEST_TEMPLATE/custom-ffmpeg.md`** - This PR template

## Key Features Implemented

### 1. Settings Storage
```typescript
// File: ~/.config/Tunelle/custom-ffmpeg.json
{
  "path": "/usr/local/bin/ffmpeg",
  "flatpakRuntimeCodecs": false
}
```

### 2. Binary Selection Flow
1. User opens Settings → FFmpeg tab
2. Clicks "Select Custom FFmpeg" 
3. File dialog prompts for binary selection
4. App validates the path exists and is executable
5. Probe runs: `-version`, `-decoders`
6. If version < 6.1 or missing required decoders → reject

### 3. Fallback/Failure Tracking
```typescript
// File: ~/.config/Tunelle/custom-ffmpeg-fallback.json
{
  "records": {
    "AAC": {"codec": "AAC", "type": "failed", "count": 3, "errorMessage": "Decoder not available"},
    "FLAC fallbacks": {"codec": "FLAC", "type": "fallback", "count": 1}
  }
}
```

### 4. Safety Measures
- Protocol whitelist: `-protocol_whitelist=file,pipe`
- User-controlled path only (never from downloads/tags)
- Minimum version check: FFmpeg 6.1+ required
- Graceful degradation: bundled decoder takes over if custom fails

## Testing

Run these commands to verify:
```bash
# Type checking  
npm run typecheck

# Unit tests
npm run test

# Linting (should have no errors)
npm run lint
```

### Manual testing checklist:
- [ ] Selecting a custom FFmpeg binary works via file dialog  
- [ ] Binary probing runs and shows version/capabilities  
- [ ] Invalid binaries are rejected with appropriate error messages  
- [ ] Fallback/failure tracking saves to file  
- [ ] Resetting to bundled removes the selection  

## Known Issues / TODOs for Next PR

1. **Flatpak support** - Need to implement runtime codec detection and Flatpak-specific dialog options (Section 7)
2. **Chromium fallback removal** - AAC `.m4a`, `.aac` files should fail completely instead of falling back to Chromium (Section 3)  
3. **UI integration** - The settings UI needs proper integration with the main settings page (not just Redux types)
4. **Test coverage** - Need unit tests for parsing, selection logic, and fallback tracking

## Related Issues

- Parent issue: [#656](https://github.com/Koeroesi86/tunelle/issues/656)  
- Related to: [#302](https://github.com/Koeroesi86/tunelle/issues/302) (decoder proxy), [#554](https://github.com/Koeroesi86/tunelle/issues/554)

## Checklist Before Merging

- [ ] All tests pass
- [ ] Type checking passes  
- [ ] Linting has no errors
- [ ] Documentation is complete
- [ ] Changes follow project conventions (see `AGENTS.md`)
- [ ] Git hooks run successfully (`git config core.hooksPath .githooks`)
