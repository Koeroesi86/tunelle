# The custom ffmpeg in a Flatpak

Options B and C of section 7 of issue [#656](https://github.com/Koeroesi86/tunelle/issues/656); option A (the runtime's ffmpeg) is in [custom-ffmpeg.md](custom-ffmpeg.md). B and C are opt-in and need no change of the manifest.

## Option B: a static ffmpeg in a folder the app can read

- The file dialog of a Flatpak is the portal's: it returns `/run/user/<uid>/doc/<id>/ffmpeg`, a path that holds that one file. `ffprobe` is not beside it, so the probe says `noFfprobe`.
- `chosenFfmpegPath` (`electron/services/ffmpeg/host-path.ts`) asks the document portal for the host path (`GetHostPaths` of `org.freedesktop.portal.Documents`, interface version 5, over the session bus with `@homebridge/dbus-native`). When the sandbox sees that same file (the user gave the folder with `flatpak override --user --filesystem=<folder> io.github.koeroesi86.Tunelle`, or it is in `~/.var/app/io.github.koeroesi86.Tunelle/`), that path is stored and `ffprobe` of the same folder is found. Otherwise the path of the dialog is kept and the probe says why.
- A portal older than version 5, or no answer, gives no host path; there is no typed path.
- The page never sends a path, as in every build.

**Not verified:** no real Flatpak run. The reply of `GetHostPaths` is read as `a{ayay}` from the portal's documentation, the test sends that shape. Whether a binary can be run from the portal's folder, and a dynamic build with its libraries, need a real sandbox.
