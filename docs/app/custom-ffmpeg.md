# The custom ffmpeg

The user can choose their own `ffmpeg` in the settings (its own Custom ffmpeg tile). It is tried before the bundled one and decodes what that one can not. Issue [#656](https://github.com/Koeroesi86/tunelle/issues/656); this page is the first pull request of it (setting, probe, selection, fallback and records for the formats supported today). More: [the decoder proxy](decoder-proxy.md), [the ffmpeg build](../development/ffmpeg-build.md).

## The setting

- The main process owns `custom-ffmpeg.json` in the app data folder (`electron/services/ffmpeg/ffmpeg-state.ts`, a Zod schema, a file that is not valid reads as the defaults). It is not part of the settings that the page saves.
- The page asks for the status (`FFMPEG_GET_STATUS`) and the actions (`FFMPEG_CHOOSE`, `FFMPEG_RESET`, `FFMPEG_CLEAR_RECORDS`) carry no path. `FFMPEG_CHOOSE` opens a file dialog in the main process, the same in every build.
- `ffprobe` is the one in the folder of the chosen `ffmpeg`; a folder without it is not used.
- `TUNELLE_FFMPEG` is for tests and counts only when no path is set.
- The settings show the path, the version, the status and why a binary is not used, the decoders it adds to the bundled one, and the records. They say that the program is run on the user's files and radio streams.

## Detected installations

- The tile sends `FFMPEG_DETECT` by itself once when it opens with no program chosen and no search done (the probes run the programs it finds with `-version` and the like, nothing is used), and "Look for installed ffmpeg" sends it again. While nothing is chosen, the first found program that is usable and adds a decoder is offered at the top of the tile ("Use it" sends `FFMPEG_CHOOSE_DETECTED` with its number, "Not now" hides the offer until the page is opened again); nothing is used without that click. When the search finds nothing and no program is chosen, the tile tells how to install one for the system (the page reads the user agent for Windows, macOS or Linux) and has a button for the download page (`FFMPEG_OPEN_DOWNLOAD`, which opens the fixed address `https://ffmpeg.org/download.html`; the page sends no address). `TUNELLE_FFMPEG_DETECT=none npm run dev` makes the search find nothing, to see that page. A program that adds more than 8 decoders shows their count, and the names open as chips. The main process (`ffmpeg-detect.ts`) looks for `ffmpeg` (`ffmpeg.exe`) in `PATH` and in the usual folders of the system (Linux: `/usr/bin`, `/usr/local/bin`, `/snap/bin`, `~/.local/bin`, Linuxbrew; macOS: Homebrew, MacPorts, `/usr/local/bin`; Windows: `C:\ffmpeg\bin`, Program Files, Chocolatey, Scoop), counts a link and its target once, leaves out the bundled and the chosen program, probes each like a chosen one and sends the list (`FFMPEG_DETECTED`: path, version, usable, reason, decoders it adds).
- Nothing found is used until the user presses "Use": the page sends the number of the entry (`FFMPEG_CHOOSE_DETECTED`), the main process takes the path from its last search and ignores a number it did not give, so the page still sends no path.
- A Flatpak finds nothing: the sandbox does not see the host's programs (options B and C are the way there).

## The probe

`probeFfmpeg` (`ffmpeg-probe.ts`) runs when a binary is first used and again when its path, size or modification time changed. It checks, in order: the file exists and can be run, `ffprobe` is next to it, `-version` reads as ffmpeg and libavcodec is 60.31 or newer (FFmpeg 6.1, read from the library so nightly builds count), `-decoders`, `-demuxers`, `-muxers`, `-encoders` and `-protocols` list the `wav` and raw PCM muxers, the PCM encoders, the `file` and `pipe` protocols and the `flac` decoder, and a FLAC sample of 64 samples (`ffmpeg-sample.ts`, made with the reference encoder `flac -0`) decodes to the expected samples and resamples with `-ar`. Each command has a limit of 20 s. A binary that fails one is **not used at all**; the bundled one takes the formats, and the settings name the reason.

The bundled build is not probed before use, and `ffmpeg-probe.integration.test.ts` checks that it passes the probe.

## Selection and fallback

`decoders()` (`electron/protocols/ffmpeg-program.ts`) gives the order: the user's binary when it passes the probe, then the bundled one. Each `ffmpeg` is used with the `ffprobe` of its folder.

- `probe-audio.ts` and the whole decode (`decoded-track.ts`) try each decoder once through `decode-fallback.ts`. A cancelled request starts no fallback.
- The windowed decode (`decode-window.ts`) starts the next decoder again from the first byte of the window when the first fails, as long as no read took bytes from the window: the output of two binaries is never joined. After a read took bytes, a failure ends the window and the track goes to the whole decode, which tries every decoder from the start. More bytes than the file said (`excess`) asks no other decoder, on purpose: the total of the window is fixed from the probe, so another binary would get the same total, and the window ends and the track goes to the whole decode, which tries every decoder in order and checks only the exit code, not a byte count. A binary that is a few samples over (encoder delay and padding differ between builds) therefore plays, as the whole decode of the first binary that exits cleanly. Fewer bytes do start the next decoder, as that looks like a binary that ended early. `windowed-track.test.ts` covers both.
- Whole and windowed decodes have a time limit that scales with the track (`decodeLimitMs`: a minute and the length of the track, an hour and a minute when the length is not known, e.g. an opened file). The whole decode is stopped when it has not ended by then; a window is stopped when its ffmpeg gives no bytes for that time, and the time that a full window waits for a read does not count. A binary that hangs is then a failure like any other, and the next decoder takes the track. `ffprobe` keeps its 20 s, and radio has no limit.
- Radio (`stream-decode.ts`) first keeps the decoders whose probe lists an ffmpeg decoder for the codec of the station (`decodersFor`, `decoders-for-codec.ts`; all of them when the codec is unknown, needs no named decoder, or no binary has one), so a binary that can not play it is not started. It then tries them in order while none has given audio, replaying the bytes the failed one took (`Recorder`); after the first audio there is no second attempt. When every decoder failed the route answers 502: the stream is never played as it comes.
- Chromium is no fallback: a track that no decoder plays is marked unplayable and not served, and `/track` gives 404 for it.

The key of a decoded copy and the `probedFiles` cache of `decoded-track.ts` hold the identity of the first decoder (`decoderIdentity`: kind, path, size and modification time; the bundled binary and one of the host by path only), so a changed binary decodes and probes again and never serves the copy of the old one.

## Records

A fallback or failure of the binary of the user is counted per codec, with the tracks (the last 20) and the last error, in the same file. They are cleared when another binary is chosen, on reset or by the user. There is no pop-up.

## Safety

The path comes from the dialog only. Every input has `-protocol_whitelist file,pipe` and `-format_whitelist` with the demuxers of the app (`ffmpeg-safety.ts`), so a crafted file can not make a binary with network or more demuxers open a URL or another file. `ffmpeg-probe.integration.test.ts` shows that a format that is not on the list is refused.

## The Flatpak runtime (option A)

In a Flatpak (`FLATPAK_ID` is set, `is-flatpak.ts`) the runtime has an `ffmpeg` at `/usr/bin/ffmpeg` (`flatpak-runtime.ts`, a fixed path that never comes from the user or from data; the `codecs-extra` extension adds decoders to it).

- It is the last decoder: custom, bundled, runtime. It must pass the same probe, which runs again at each start (the cache is in memory), so a changed extension is seen. It gets the same input safety as every decoder.
- The setting `useRuntime` is on by default, in `custom-ffmpeg.json` (an older file reads as on) and is set by `FFMPEG_SET_RUNTIME` with a boolean; anything else is ignored. The settings show the switch only in a Flatpak, with the decoders the runtime adds and why it is not used.
- `hasDecoder` also asks the runtime, so a format only it can decode is still decoded and served. A runtime that is off or fails the probe adds nothing.
- Failures of the runtime are not in the records: they describe the binary of the user.
- Not checked in a real Flatpak build: the probe on the runtime's ffmpeg 7.1, the `codecs-extra` extension and the switch in the running app. Options B and C: [custom-ffmpeg-flatpak.md](custom-ffmpeg-flatpak.md).

## Tracks without a decoder

AAC (`.m4a`, `.m4b`, `.m4r`, `.aac`) goes through the same selection as the other codecs, and the bundled build has no `aac` decoder (patents, [#549](https://github.com/Koeroesi86/tunelle/issues/549)). It plays when the user's binary or the Flatpak runtime has `aac` or `aac_fixed`.

- `codecDecoders` (`shared/ffmpeg/codec-decoders.ts`) names the ffmpeg decoders that play each codec of the library, and `missingCodecDecoders` (`electron/services/ffmpeg/missing-decoders.ts`) lists the codecs that none of the decoders in use has. The set is computed from the probes each time it is asked for, not stored: no migration. The tracks of the library play at once when a decoder appears; the formats that only ffprobe reads (raw AC-3, E-AC-3, DTS, AMR, TTA, TAK, Musepack) were never stored, so a change of the binary or of the runtime switch that gives a codec its first decoder starts a complete scan (`applyChange` in `register-ffmpeg-listeners.ts`). A change that takes a decoder away starts none: the stored tracks stay and are marked by the same computation, and a scan skips files that did not change, so it would change nothing.
- Outside the settings a notice over the bottom of the pages (`MissingDecodersNotice`, not on the settings tab) names the codecs that no decoder plays while `missingDecoders` is not empty, with "Set up ffmpeg", which opens the settings tab and scrolls to the tile (`id="custom-ffmpeg"`), and "Not now", which hides it until the next start. It shows only when something cannot be played, so a user who needs no other decoder is not asked.
- The main process sends it to the page (`MISSING_DECODERS`, after `FFMPEG_GET_MISSING` and each status). The track lists strike the title through and put the decoders in the `title` of the row (`tracks.missingDecoder`); touch screens see the strike-through only.
- The scan and the rescan keep these tracks (only an unsupported codec is dropped), so choosing an ffmpeg with the decoder makes them play at once.
- The loudness measurement skips them and stores no failure (`skippedCodecs` of `LoudnessVersions`): they are not counted as waiting, and are measured when a decoder is there.
- **Symptom in the e2e specs:** an AAC fixture does not play with the bundled ffmpeg. They use the MP3 fixtures instead; set `TUNELLE_FFMPEG` to an ffmpeg with `aac` to test AAC.

## Not yet

- The Flatpak options B and C are in [custom-ffmpeg-flatpak.md](custom-ffmpeg-flatpak.md); no real Flatpak run has checked them.
- `ffmpeg-whitelist.integration.test.ts` runs the whitelists with an ffmpeg that has the `http` protocol (`TUNELLE_NETWORK_FFMPEG`, else `ffmpeg` of the PATH) against a local server, and is skipped when none has it, so a runner without one shows nothing. The `distro-ffmpeg` job runs it with the ffmpeg of Ubuntu 24.04.
- The binaries and formats that were tried, and what was not: [custom-ffmpeg-tested.md](custom-ffmpeg-tested.md). Only the `distro-ffmpeg` job of CI runs the ffmpeg of Ubuntu 24.04, the minimum.
