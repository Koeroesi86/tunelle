# Checks in CI

The list and order of the checks is in [CLAUDE.md](../../CLAUDE.md). The workflows are in `.github/workflows/`: `test.yml`, `dist.yml`, wired together by `pr-checks.yml` for pull requests and `build.yml` for `master`.

Checks 1, 2, 3 and 7 run once on Linux (the `static` job of `test.yml`). The `test` job, which starts at the same time as `static`, runs 4, 5, 6 and the build of 8 on Linux, macOS and Windows; `dist.yml` does the rest of 8. The integration tests (5) are a step of the `test` job, so `required-checks` of `pr-checks.yml`, the one check that `master` requires, fails when they fail on any system ([integration-tests.md](integration-tests.md)).

Pull requests also run `fallow audit --base` (findings of the changed files), CodeQL, dependency review (high severity, GPL/AGPL licences denied) and OSV.

The decode-only ffmpeg has its own workflow, `ffmpeg.yml`, which `dist.yml` calls before packaging and `test.yml` calls before the end to end tests, which play what it decodes (the build is cached per system: a planning job on one Ubuntu runner builds only the systems without a cache, so nothing starts on macOS or Windows unless the source changed) ([ffmpeg-build.md](ffmpeg-build.md)).

How pull requests are rebased and released is in [releases.md](../release/releases.md).

`dist.yml` also runs `npm run test:updater` on the macOS runners after the smoke test of the packaged app: the own updater of macOS replaces the app bundle, which needs the packaged app ([updater.md](../app/updater.md)).

More: [CI runners that are slow or missing](ci-runners.md).

The `distro-ffmpeg` job of `test.yml` installs the ffmpeg of Ubuntu 24.04 (6.1, checked to be 6.1), decodes the fixtures of `e2e/fixtures/` with it alone, and runs the integration tests of `electron/protocols` and `electron/services/ffmpeg` with it as `TUNELLE_FFMPEG` and `TUNELLE_NETWORK_FFMPEG`, so the whitelist test runs there ([custom-ffmpeg-tested.md](../app/custom-ffmpeg-tested.md)). The tests alone would pass when that binary failed and the bundled one took over, which is why the decode with it alone comes first.

## Systems on a pull request

A pull request runs one system of each kind: `ubuntu-latest`, `macos-15` (arm64) and `windows-2025` in `test.yml`, and the Flatpak on `ubuntu-latest`, `macos-15` and `windows-2025` in `dist.yml`. `master`, `release.yml` and a pull request with the `full-ci` label run all eight systems. The `plan` job of each workflow lists the systems as JSON with a `pr` flag, and drops the ones without it when the `full` input is `false`; `pr-checks.yml` passes `full` from the label, and starts again when a label is added or removed (a run in progress is cancelled by the concurrency group, so add the label before the checks matter). The Store package of arm64 (`certification-arm64`) is skipped without `full`, as its package is not built.

What a pull request does not run is the Ubuntu 22.04 AppImage (the glibc check of `npm run check:dist`), the arm64 systems and macOS on Intel, so a failure that is specific to one of them shows on `master` after the merge. Add `full-ci` to a change of the packaging, the updater, ffmpeg or code that differs by system or processor.

## Caches

The repository's cache is limited to 10 GiB, and GitHub evicts the oldest entries when it is full. The apt downloads of `test.yml` and `dist.yml` are saved under a key with the run id, so every run adds one, and a pull request writes caches that no other ref reads. `cache-cleanup.yml` deletes the caches of a pull request when it closes, and every day (and by hand) the caches of pull requests that are not open and all but the newest apt cache of each name and ref. A run that needs a deleted cache builds it again.

The `test` job keeps `.cache/vitest` (the transformed modules of Vitest, `fsModuleCachePath` in `vitest.config.ts`, about 11 MB) for each system. It is saved under a key with the commit and restored from the newest one with the same lock file, so a run only transforms what changed; the daily cleanup keeps the newest of each name and ref. `npm run lint` needs no cache ([lint.md](lint.md)).

On the `ubuntu-26.04` runner image apt failed with `Temporary failure resolving` for the Ubuntu mirrors while the mirrors were up. The Ubuntu test job prints the resolver, and when `archive.ubuntu.com` does not resolve it adds 1.1.1.1, 8.8.8.8 and 9.9.9.9 as DNS servers of `systemd-resolved` (or to `/etc/resolv.conf`) before apt runs. `dist.yml` and `pages.yml` have no such step yet.

## Reading a red run

- `npx tsx scripts/checks/ci-failure.ts <run id>` prints the failed jobs. It shows `UNKNOWN STEP` for the log lines and the step name in its first line (here `Integration tests`); `gh run view <run> --json jobs` lists each step with its conclusion.
- A failed step skips the ones after it in the same job: when `Integration tests` fails, `npm run build` and the end to end tests of that system did not run, so a green rest of the run says nothing about them.
- `required-checks` only reports that another job failed.
- Compare with `master` first (`gh run list --workflow pr-checks.yml`): it is red often, with failures that are not in the change (`unit-test-isolation` on macos-15-intel, the `vi.waitFor` of `electron/listeners/persistence.integration.test.ts` on windows-2025, which timed out waiting for a reply and passed on the other systems, see [#377](https://github.com/Koeroesi86/tunelle/issues/377)). Run the failed job again (`gh run rerun <run> --failed`) before changing code for a failure like that.
- `digest-mismatch: error` in the log of a test job is the cache restore and not the failure.
- `no loadedmetadata of tunelle://app/track?path=…/smoke.wav (readyState 0, networkState 2)` in `smoke:packaged` of `Dist (linux arm64 flatpak)` (run 44555385096, attempt 1, 19 November): the arm64 runner has no audio device (`SyncReader::Read timed out`, `Falling back to ALSA` in the log) and the audio element got no metadata in 15 s; attempt 2 passed with the same code. The waits in the page (`audioTimeout` in `scripts/checks/smoke.js`) are now 30 s, and the limit of the debugging socket is the `timeout` of 60 s plus three of them. The `FAIL electron-window-state: Cannot find module 'electron'` line of the dependency list is not the cause: plain Node cannot load `electron`.

## `tar` override and node-gyp

- Symptom: `npm ci` fails in a `node-gyp rebuild` with `gyp ERR! TypeError: extract needs input or file`. It was seen when the app still compiled the `sqlite3` addon; `node-gyp` remains a dependency of electron-builder.
- Cause: the `tar` override of `package.json` is `^8` for all packages (#688, OSV advisories), and node-gyp up to 13.1.0 calls `tar.extract` in a way tar 8 rejects.
- Fix: `overrides` raises `node-gyp` to `^13.2.0`, which asks for `tar` 8, as `@electron/rebuild` still asks for `node-gyp` `^12.2.0`. Remove the override once it allows 13.2.0. node-gyp 13 needs Node `^22.22.2`, `^24.15.0` or 26 and later.

## `semver` override

- `electron-updater` and `app-builder-lib` (26.x) ask for `semver` `~7.7.3`, and no 7.7 release has the fix of GHSA-rfgr-cjwv-66j6 (7.8.6), so `npm update semver` leaves 7.7.4 and `osv-scan` fails.
- `overrides` of `package.json` raises that range only (`semver@~7.7.3`). Remove it once both ask for a range that allows 7.8.6.

## `domutils` override

- `osv-scan` failed with six advisories (GHSA-42h4-gpjh-8xhf and others) for `domutils` 3.2.2, which only `@doyensec/electronegativity` (dev) reaches through `cheerio` 1.2.0 and its `css-select`, `cheerio-select` and `htmlparser2`; all fixes are in 4.1.0.
- `overrides` of `package.json` raises `domutils` to `^4.1.2`. `npm run security:electron` still gives the same findings. Remove it once `cheerio` asks for a range that allows 4.1.x.
- The same scan then reported `postcss-selector-parser` 7.1.6 (GHSA-67xj-gfww-g738, fixed in 7.1.8, dev, through `css-loader`); `npm update postcss-selector-parser` moved the lockfile to 7.2.1, as the Dependabot pull request does.

## Failures that master has too

`npx tsx scripts/checks/ci-compare.ts [pr number]` reads the jobs of the latest runs of the pull request's head commit and of `master` (`gh`, no local run) and says for each failed job: NEW (master passed), also on master, or not run on master (a pull request runs fewer systems than `master`). It exits 1 on a new failure or one that master did not run. An older script of this name ran the checks twice in the same checkout and compared nothing. Symptom that led here: a session called failures "pre-existing" without evidence and answered "passed" for the run of another branch; `check-ci` now names the branch and commit first.
