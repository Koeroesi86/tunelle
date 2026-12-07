# The custom ffmpeg in a Flatpak

Options B and C of section 7 of issue [#656](https://github.com/Koeroesi86/tunelle/issues/656); option A (the runtime's ffmpeg) is in [custom-ffmpeg.md](custom-ffmpeg.md). B and C are opt-in and need no change of the manifest.

## Option B: a static ffmpeg in a folder the app can read

- The file dialog of a Flatpak is the portal's: it returns `/run/user/<uid>/doc/<id>/ffmpeg`, a path that holds that one file. `ffprobe` is not beside it, so the probe says `noFfprobe`.
- `chosenFfmpegPath` (`electron/services/ffmpeg/host-path.ts`) asks the document portal for the host path (`GetHostPaths` of `org.freedesktop.portal.Documents`, interface version 5, over the session bus with `@homebridge/dbus-native`). When the sandbox sees that same file (the user gave the folder with `flatpak override --user --filesystem=<folder> io.github.koeroesi86.Tunelle`, or it is in `~/.var/app/io.github.koeroesi86.Tunelle/`), that path is stored and `ffprobe` of the same folder is found. Otherwise the path of the dialog is kept and the probe says why.
- A portal older than version 5, or no answer, gives no host path; there is no typed path. The `user.document-portal.host-path` attribute of the file, the other way that issue #656 names, was left out: Node reads no extended attributes itself.
- The page never sends a path, as in every build.

`GetHostPaths` takes document ids (`as`, the `<id>` of the dialog's path) and answers `a{say}`. Until this was fixed the app sent the paths as `aay`, the call failed and every chosen file kept the portal's path, so the probe said `noFfprobe` whatever the permissions. To check the signature: `gdbus introspect --session --dest org.freedesktop.portal.Documents --object-path /org/freedesktop/portal/documents`.

Flatpak reserves `/usr`: `--filesystem=/usr/bin` is ignored, a program there needs option C.

**Not verified:** no real Flatpak run. Whether a binary can be run from the portal's folder, and a dynamic build with its libraries, need a real sandbox.

## Option C: a program of the host with `flatpak-spawn --host`

- When the host path of the chosen file is not seen by the sandbox, `chosenFfmpeg` stores it with `host: true` (`custom-ffmpeg.json`). `Decoder.host` and `probeFfmpeg(path, host)` carry it, and every start goes through `launch` (`host-launch.ts`): `flatpak-spawn --host --watch-bus <program> <args>`. `ffprobe` is the one in the same host folder. `--watch-bus` ends the host process when the app goes away, as `SIGKILL` of the radio decoder can not be forwarded (#601).
- A file in `/usr`, `/bin`, `/sbin` or `/app` is always the host's, though `stat` finds a file at that path: it is the runtime's. Before, choosing the host's `/usr/bin/ffmpeg` stored `host: false` and ran the runtime's ffmpeg, with no sign but its version in the settings. To check: choose `/usr/bin/ffmpeg` and compare the version with `ffmpeg -version` on the host.
- Without the permission the probe says `noHostAccess` and the settings say that the permission lets the app run any command on the host, and show the command: `flatpak override --user --talk-name=org.freedesktop.Flatpak <FLATPAK_ID>`. The manifest has no new entry, and the user gives the permission, which lets the app run any host command. Choosing the file is the user's step.
- With the permission, the search for installed ffmpeg (`ffmpeg-detect.ts`) asks the host's `sh` for the `ffmpeg` of its `PATH` and of the usual Linux folders: the sandbox can not `stat` them. The paths are arguments, not part of the script. The search has a limit of 10 s, and one that fails or takes longer finds nothing. Only the chosen program is left out of the list. A found one is stored with `host: true` and, as elsewhere, only when the user picks it.
- Without the permission (`flatpak-spawn --host true` fails, also with a limit of 10 s) the host is not searched. The tile shows the explanation and the command right after the search, not the install steps, as the host may well have an ffmpeg. After giving the permission, restart the app.
- The input and output paths are the same on the host only where the sandbox maps them so (music folders given by permission, the cache in `~/.var/app/<id>/`).
- The file is not looked at with `stat` (the sandbox can not see it): a wrong path shows as `noProbe`.

**Not verified for C:** `flatpak-spawn` with stdin and stdout pipes, exit codes, that `--watch-bus` ends the host process, and the paths of cache and music on the host. No real Flatpak was run; the unit tests mock `execFile`.
