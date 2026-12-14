# Developing and building

| Command                     | Purpose                                                                       |
| :-------------------------- | :---------------------------------------------------------------------------- |
| `npm run dev`               | Start development server                                                      |
| `MOCK_UPDATE=1 npm run dev` | Development server with a mocked update on the splash (nothing is installed)  |
| `npm run build`             | Compile the app to `/out` and `/build`                                        |
| `npm run typecheck`         | Type-check the whole project                                                  |
| `npm run ffmpeg`            | Build the decode-only ffmpeg that `npm run dist` packages ([ffmpeg-build.md](ffmpeg-build.md)) |
| `npm run dist`              | Build for current OS (needs `npm run ffmpeg` first, and Rust with `cargo`; on Linux also `libasound2-dev`, [native-engine.md](../app/native-engine.md)) |

`npx tsx scripts/checks/verify.ts` runs the checks of [CLAUDE.md](../../CLAUDE.md) in order and prints only the end of the one that failed.

## Environment variables

- `TUNELLE_NO_UPDATE=1` turns the updater off (see [updater.md](../app/updater.md)).
- `TUNELLE_GPU=0` draws the window as a machine with no GPU does (no transparency or blur, no bars or motion), `TUNELLE_GPU=1` as one with a GPU, whatever the machine has (see [software-rendering.md](../app/software-rendering.md)). `TUNELLE_GPU=0 npm run dev` tries it.
- `TUNELLE_METERED=1` makes the connection count as metered, so the update asks before it downloads (see [updater.md](../app/updater.md)).
- `TUNELLE_FFMPEG=<absolute path of an ffmpeg>` stands for a custom ffmpeg in the tests; it counts only while the user has chosen no path (see [custom-ffmpeg.md](../app/custom-ffmpeg.md)).
- `TUNELLE_FFMPEG_DETECT=none` makes the search for an installed ffmpeg find nothing, to see how the settings tell the user to install one (`TUNELLE_FFMPEG_DETECT=none npm run dev`, see [custom-ffmpeg.md](../app/custom-ffmpeg.md)).
- `TUNELLE_RADIO_DIRECTORY=<url>` replaces the station directory. The smoke tests set both variables, the second to a station of their own.
- `TUNELLE_ARCHIVE_URL=<url>` replaces `https://archive.org` for the whole [Internet Archive](../app/internet-archive.md); redirects stay within that host and the hosts below it. The end to end tests set it to a fake Archive.
- `TUNELLE_LOUDNESS_IDLE_SECONDS=<seconds>` is how long no folder must have been scanned before the loudness of the library is measured in the background (30 by default, see [loudness-measurement.md](../app/loudness-measurement.md)). The end to end test of the measurement sets it to 0.
- `TUNELLE_WATCH_MIN_SECONDS=<seconds>` is the shortest wait between two looks at a watched folder for a change (10 by default; a look takes a hundredth of the time it needs, so a big tree or a network drive waits longer). The end to end tests set it to 1, so a test that adds a file to a folder does not wait for the next look.
- `TUNELLE_MEDIA_CONTROLS=<path>` is the addon of the media controls of macOS and Windows, in place of the packaged one (see [native-media-controls.md](../app/native-media-controls.md)).
- `TUNELLE_APP_DATA=<folder>` replaces the app data folder, where the library lives. The end to end tests set it to the profile of the run: on macOS and Windows the app data folder does not follow `HOME`, and a test would use the library of the user.

## The `@shared` import alias

Code in `shared/` (used by `electron/` and `client/`) is imported as `@shared/utils/wait`, not with `../../shared/...`. It is set in four places: `paths` in `tsconfig.json`, `resolve.alias` in `scripts/tooling/config/webpack.config.base.js`, `alias` in `vitest.config.ts`, and, because `tsc` leaves the alias in the compiled files of the main process and node can not resolve it, `scripts/tooling/alias-paths.js`, which `scripts/tooling/tsc.js` runs over `out/` after every emit and which turns `@shared/x` into a relative path. A new alias needs the same four places.

## Scripts in TypeScript

The scripts that only developers and the Claude hooks run (`scripts/checks/verify.ts`, `ci-failure.ts`, `docs-check.ts`, `perf-profile.ts` and the two modules `perf-library.ts` and `screenshot-media.ts` they use, `screenshot-fixtures.ts`) and the tests of every script are TypeScript, started with `npx tsx scripts/<name>.ts` (`tsx` is a dev dependency) and checked by `npm run typecheck` (`tsconfig.scripts.json`). The scripts that the workflows run (`version.js`, `store-submission.js`, `merge-update-files.js`, `flatpak-repo.js`, `build-site.js` and the others) and the build (`tsc.js`, `build.js`, `postinstall.js`) stay JavaScript: several workflows run them with plain `node` and no `npm ci`, so they must not need `tsx`. A script that a workflow runs, or that another JavaScript script requires, is not converted.
- `TUNELLE_UPDATE_URL=<address>` replaces the address the macOS app reads `latest-mac.yml`, its signature and the zip from (the latest GitHub release by default), and `TUNELLE_UPDATE_PUBLIC_KEY=<base64>` adds a key that the signature may be from. The end to end test of the updater sets both, with a feed and a key of its own (see [updater.md](../app/updater.md)).
