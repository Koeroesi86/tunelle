# The device output of the native audio engine

A part of [native-engine.md](native-engine.md).

## Device output

The `device` cargo feature adds output through [cpal](https://github.com/RustAudio/cpal) (`native/engine/src/device.rs`); on Linux it needs `libasound2-dev`. `tunelle-engine --list-devices` prints the ids, `--output device` plays to the default device and `--output device:<id>` to one of them. The stream is opened at the rate and channel count of each file, in `f32` when the device takes it, else in the widest integer (16 bit only for a 16 bit file). A rate or channel count that the device does not have is converted to (below). The `position` events count the samples handed to the output, so they run ahead of what is heard by the queue (4 chunks of 1024 frames) and the buffer of the device, and a `load` right after `ended` can cut that tail (a queued track does not).

### Tried on Linux

A laptop with an ALC298 codec, PipeWire 1.6.12, cpal 0.18.2, silent files of 2.5 seconds or more, the hardware read from `/proc/asound/card*/pcm*p/sub0/hw_params`:

| Output | File | Hardware | A second process |
|---|---|---|---|
| `alsa:hw:CARD=3,DEV=0` | 44.1 kHz, 16 bit | 44.1 kHz, `S32_LE` | device busy |
| `alsa:hw:CARD=3,DEV=0` | 48 kHz, 24 bit | 48 kHz, `S32_LE` | device busy |
| `alsa:hw:CARD=3,DEV=0` | 96 kHz, 24 bit | refused by the engine: the device does not offer it | |

So the direct ALSA device gives rate switching and exclusive use with cpal alone. `alsa:default` goes through PipeWire and opened at all three rates, but the default sink was a Bluetooth device, so what the hardware does there is not known. Not tried: audible output, glitches over a long time, unplugging, taking a device that PipeWire is using, macOS and Windows.

The output device setting marks the `alsa:hw:` ids as exclusive, as `hw:` and `plughw:` carry the same name. `plughw:` is not marked, as ALSA may convert there. The mark does not mean bit-perfect: the gain, the equalizer and the volume still change the samples unless [bit-perfect output](native-engine-page.md#bit-perfect-output) is on. The Flatpak cannot reach ALSA, so it lists none.

## Rate switching through the sound server

With [bit-perfect output](native-engine-page.md#bit-perfect-output) on, the page sends `matchRate {on: true}`. On Linux the engine then sets `PULSE_PROP` to `node.force-rate=<rate of the stream>` before it builds a stream, after any properties the user had in it. The ALSA PulseAudio plugin, which cpal's `alsa:default` goes through in the Flatpak, reads the variable for each PCM it opens. When the flag changes, the stream of a loaded track is opened again at the same position. With it off, `PULSE_PROP` is what the process was started with. The file output and other systems ignore the command.

Measured on 2026-12-14 in the installed Tunelle Flatpak (runtime 25.08), PipeWire with `clock.allowed-rates` `[48000]`, built-in speakers, silent files, the engine run by hand with `PULSE_PROP` and `--output device`, the hardware read from `/proc/asound/card*/pcm*p/sub0/hw_params`:

| `node.force-rate` | File | Hardware |
|---|---|---|
| not set | 44.1 kHz | 48 kHz |
| 44100 | 44.1 kHz | 44.1 kHz, the sink input `float32` 44100 Hz |
| 96000, which the speakers lack | 96 kHz | 48 kHz |

The rate stayed at 44.1 kHz while the file was loaded or playing; paused for about 8 s, the device was closed. The same day, with no `PULSE_PROP` set from outside, the engine run by hand in that Flatpak and sent `matchRate` set it itself: the hardware was at 44.1 kHz for a 44.1 kHz file, 48 kHz after loading a 48 kHz one, 44.1 kHz again for the next 44.1 kHz one, 48 kHz after `matchRate {on: false}` and 44.1 kHz with it on again. So the variable set inside the process is read, for every stream.

Not tried: the switch in the built app, another app playing at the same time, a USB DAC, audible output, and a native (not Flatpak) package.

## Choosing and losing a device

`devices` is answered by `devices {devices: [{id, label}]}`, empty for the file output. `device {id}` plays on that device from then on, `device` without an `id` on the default one; an id that is not there is an `error` and the old device stays. A loaded track goes on from where it was rendered to, so what was still queued for the old device is skipped. cpal does not tell that a device was plugged in, so the app asks for the list again when it shows it.

When the stream says that its device is gone, the engine says `deviceLost` and stops playing; `play` opens the same device again, and `device` another one first. Saving the choice and finding it again by its name is the app's.

With the engine on, the page shows the engine's list in the same setting (`devices` is asked when `EngineAudioComponent` mounts, on Chromium's `devicechange` and after `deviceLost`) and sends `device` for the saved choice, found as for the [audio context](audio-context.md). The two players share the one saved choice, but not the ids, and cpal can name a device differently from Chromium, so a choice made with one can show as missing with the other until it is picked again. A device that is only seen by cpal is listed again at the next `devicechange` of Chromium or the next start. On the Linux laptop above, `device` to `alsa:default` in the middle of a silent file went on at the same position, and an id that is not there left it playing. Unplugging has not been tried, and no switch was listened to.
