# The Microsoft Store

A release goes to the Microsoft Store through `store.yml` (the workflow `Store submission`). The Store brings the update to the installed apps after its certification.

## When it runs

`release.yml` calls it after every release it publishes, it runs weekly (Wednesday) for the latest release, in case a release was skipped because a submission was still in certification, and by hand it takes the tag of a release (`workflow_dispatch`).

- An automatic run commits. It skips quietly when there is nothing to do yet (a submission in certification, or a release that is not greater than the version in the Store), and fails when somebody has to look (a draft, or a failed submission that is still there). This is `decide` of `scripts/release/store-submission.js`.
- By hand it stops on everything it cannot submit, and without `commit` it only makes the draft.

## The draft

A draft is left to be looked at in Partner Center, not changed there: a submission made through the API is changed only through the API (a change in Partner Center ends its use by the API, and may leave it in an error state). So the draft is deleted in Partner Center, before the run with `commit`.

## The package

Both packages of the release (x64 and arm64) are put in one bundle, as the Store developer CLI (`msstore`) takes `.msix`, `.msixbundle` and `.msixupload` and not the `.appx` of the release. The Store signs the package itself, so the bundle needs no signature. The release notes of the draft are the summary of the release followed by a link to the releases (`RELEASE_LINK` of the workflow, and one for each other language of the listing, `RELEASE_LINK_HU`), the generic text without a summary, see [release-notes.md](release-notes.md), and the description of each listing is `store/listing/<language>.txt` (see `listing` below), and with `commit` it is then submitted.

## Secrets

The secrets of the Microsoft Entra application (Manager role in Partner Center) are in the environment `microsoft-store`, limited to `master`, with no reviewer: an automatic run starts by itself. The Store product ID is its variable `MS_STORE_PRODUCT_ID`. Certification then runs on the side of Microsoft.

## `scripts/release/store-submission.js`

- `notes <file> <result> <notes> [<language>=<notes>]...` writes the submission in `<file>` to `<result>` with the release notes of its listings set to `<notes>` and the packages of the earlier submission marked for deletion (all but the one pending upload), or to the notes of the language of the listing (`hu` for `hu-hu`), for `msstore submission updateMetadata`.
- `listing <file> <result> <folder>` writes the submission in `<file>` to `<result>` with the description of every listing replaced by the text of `<folder>/<language>.txt` (`store/listing/`: `en.txt`, `hu.txt`; `hu` for `hu-hu`). A listing without a file keeps its text, a file that no listing takes, or a text over 10,000 characters (the limit of the Store), fails. The repository owns the description: a change made in Partner Center is overwritten by the next release, so edit the file, not the listing.
- `decide <status file> <submission file> <tag> <automatic>` says whether the release is submitted now (`submit=true` or `false` and the reason, also to `$GITHUB_OUTPUT`).
- `status <file>` fails unless the last submission in the output of `msstore submission status` is published.
- `started <status file>` prints `starting` while the committed submission is in `CommitStarted` or `PreProcessing`, `started` once it is in certification or beyond, and fails in any other state (`CommitFailed`, `PreProcessingFailed`: the Store did not take it and it shows as a draft again).
- `check <tag> <file> <package version>...` fails when the release cannot go to the Store, with the output of `msstore submission get` in `<file>`.

`store.yml` runs both `status` and `check` before it submits a release. The Store takes a version only when it is greater than the one of the last submission and its fourth part is 0 (the Store keeps that part for itself, electron-builder adds the 0). After the commit `store.yml` waits (every 30 seconds, at most 15 minutes) until the submission is in certification, so a submission that the Store rejects in that time fails the run and prints its `StatusDetails`; one that is still in `CommitStarted` or `PreProcessing` then passes with a warning (see below); it does not wait for the certification itself, which takes days on the side of Microsoft. A submission that is not published (in certification, or failed and still there) blocks the next one: the Store keeps one per app, and nothing here deletes or cancels it.

## A failed status read

`msstore submission status` exits with -1 and prints only `Error!` when any of its calls to Partner Center fails (it logs the exception only with `--verbose`). On 2026-11-27 one such read, after four of `CommitStarted`, failed the release run of `v26.11.29` although the submission went through. The wait after the commit therefore reads again after a failed read, and fails after five in a row; check the submission in Partner Center then, before running anything again. A run that fails in this step has already committed the submission.

## A long `PreProcessing`

The Store usually goes on to certification in about 4 minutes, but the releases of 2026-12-17 and 2026-12-21 were still in `PreProcessing` after 15 and the run failed, although the submission was committed (the first went out). Such a run now passes with a warning and says so in its summary: look in Partner Center, and do not run it again. A rejection that comes later does not fail that run; the weekly run fails on a failed submission that is still there.

## The certification kit (`wack.yml`)

The Windows App Certification Kit (the tests that Partner Center runs on a package) runs on the x64 package, so a problem shows before the submission, and a run of the installed package shows that it does not look for updates on GitHub. The second is also done for the arm64 package on an arm64 runner (`windows-11-arm`), where the kit is not installed (its image has the SDK without it, and nothing says it runs on arm64), so the Store package of that processor is installed and started at least.

`dist.yml` calls it with the package it built, so it runs for every pull request and before a release is published; by hand it checks the package of a published release (the latest, or the tag it is given). The package is unsigned, so a copy of it is signed with a certificate made for the run, which the kit needs to install it; the package that is uploaded to the Store is the one of the release.

## The custom ffmpeg (#656)

The settings (Custom ffmpeg) let the user choose an ffmpeg of their own, also in this build. Our reading of policy 7.20 is that nothing forbids it: the app does not offer to download or install ffmpeg (10.2.3: the status of the settings has `store` from `process.windowsStore`, and then the page shows no install steps and no download button, and the main process opens no page for `FFMPEG_OPEN_DOWNLOAD`; the search for installed programs stays), works without it, and says that the chosen program is run on the user's files. The bundled decoder has no AAC, E-AC-3, DTS, TrueHD, MLP, AMR, WMA voice or IMA4 (in CAF) (`decoders` of `scripts/ffmpeg/ffmpeg-source.json`). See [the custom ffmpeg](../app/custom-ffmpeg.md).

The Store listing and the certification notes must describe the option. The texts are below; **pasting them into Partner Center is a manual step** (`store.yml` puts the description of `store/listing/` and the release notes into the draft, never the certification notes), done before a submission with `commit`, as a change in Partner Center ends the use of a draft by the API.

The last paragraph of `store/listing/en.txt` and `hu.txt` is this text, so it goes out with every submission:

> Tunelle plays FLAC, ALAC, WAV, MP3, Opus, Ogg Vorbis, DSD, WMA and more with its built-in decoder. AAC, E-AC-3, DTS, TrueHD, MLP, AMR, WMA Voice and IMA4 are not built in: to play them, you can choose an ffmpeg program that is already on your computer in Settings, under Custom ffmpeg. This is optional, and everything else works without it.

Certification notes:

> Settings has an optional "Custom ffmpeg" option. The user can choose an ffmpeg program that is already installed on their computer, either with a file dialog or from a list of the ones found in PATH and the usual folders. The app does not download, install or offer to download ffmpeg or any other program in the Store build. The app works without this option, with its built-in decoder. A chosen program is run by the app to decode the user's own audio files and radio streams, and the settings say so. Without it, formats that are not built in (such as AAC) are shown as unplayable.
