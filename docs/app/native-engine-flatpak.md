# The native audio engine in the Flatpak

A part of [native-engine.md](native-engine.md), for [#874](https://github.com/Koeroesi86/tunelle/issues/874): is there exclusive output in the Flatpak, and what to say about it. Written 2026-12-17.

## What there is

`finishArgs` of the Flatpak (`package.json`) holds `--socket=pulseaudio` and no `--device`. So the engine reaches only the sound server: the ALSA `hw:` devices are not listed and there is no exclusive output. Rate matching works through `node.force-rate` ([rate switching](native-engine-device.md#rate-switching-through-the-sound-server)), measured on 2026-12-14 in the installed Flatpak on built-in speakers.

The Flatpak of the website comes from the repository of the project ([the Flatpak repository](../release/flatpak-repository.md)), not from Flathub, so no Flathub review stands in the way today. It would if the app were submitted.

## Decision

- **No `--device=all` in `finishArgs`.** It is the permission that shows `/dev/snd` to the app, but it shows every device, the cameras and microphones too, and Flathub marks an app that asks for it. Exclusive output is an option of a listener who has a DAC, not of every listener.
- **For a listener who wants it: the override of Flatpak**, `flatpak override --user --device=all io.github.koeroesi86.Tunelle` (undone with `flatpak override --user --reset io.github.koeroesi86.Tunelle`), after which the app has to list `alsa:hw:` devices as the native package does. **Only the permission was tried** (step 1 below), not that the app then plays on a card, so it is not in `install.md` or on the site yet.
- **PipeWire has no exclusive stream for an app that has only the sound server.** None was found: the stream of the engine is a client of the server, which mixes and may resample it. This comes from the documents of Flatpak and the forums of Flathub (a search on 2026-12-17), not from a test, and it says nothing about what a newer PipeWire adds.
- **What the app says:** in the settings, with the engine on in a Flatpak, a hint (`engine.flatpakHint`) says that the output is shared and only the rate follows the file. The main process finds the sandbox from `FLATPAK_ID` and passes `--flatpak` to the preload script (`getEngineArguments`, `electronAPI.flatpak`). Other languages show the English text until they are translated. Not on the site yet ([website](../development/website.md)), as the site does not describe the output settings. In a test, set `FLATPAK_ID` yourself: an IDE that runs in a Flatpak has it in its shell.

## To try

Steps 2 and 3 need a USB DAC, which the session that wrote this could not reach:

1. Done on 2026-12-17 (the laptop of the other sections, installed Flatpak): `flatpak run --device=all --command=ls io.github.koeroesi86.Tunelle /dev/snd` lists `by-id`, `by-path`, `controlC0`, `controlC1` (cut at 5 lines), so the one-off permission shows the cards. The same without `--device=all` was not run in this check; that the Flatpak lists no `alsa:hw:` is from the run of 2026-12-14.
2. With the override, the output setting lists `alsa:hw:` entries, and one of them plays a 96 kHz file with the hardware at 96 kHz (`/proc/asound/card*/pcm*p/sub0/hw_params`).
3. Whether the sound server lets go of the card: a device that PipeWire holds is busy for `hw:`, as with the native package ([tried on Linux](native-engine-device.md#tried-on-linux)).

If 2 and 3 work, `install.md` gets the override and the settings say so; if not, the settings and the site say that the Flatpak has no exclusive output.
