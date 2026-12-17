# The device output of the native audio engine

A part of [native-engine.md](native-engine.md).

## Device output

The `device` cargo feature adds output through [cpal](https://github.com/RustAudio/cpal) (`native/engine/src/device.rs`), and exclusive output of its own on macOS and Windows ([below](#exclusive-output-on-macos-and-windows)); on Linux it needs `libasound2-dev`. `tunelle-engine --list-devices` prints the ids, `--output device` plays to the default device and `--output device:<id>` to one of them. The stream is opened at the rate and channel count of each file, in `f32` when the device takes it, else in the widest integer (16 bit only for a 16 bit file), or at the depth of the track on a [held device](#bit-depth-of-a-held-device). A rate or channel count that the device does not have is converted to (below). The `position` events count the samples handed to the output, so they run ahead of what is heard by the queue (4 chunks of 1024 frames) and the buffer of the device, and a `load` right after `ended` can cut that tail (a queued track does not).

### Bit depth of a held device

A held device is one the engine alone plays on: the `exclusive:` entries and ALSA's `hw:` ids. It runs at the narrowest format that holds the bits of the track (`pick_format`): 16 bit for a 16 bit track, 24 for 17 to 24, else 32 bit integer (`f32` holds 24 bits) or float, and a wider one where the device lacks that. All bits of a 32 bit integer file arrive when nothing changes the samples, a channel or rate conversion included, but not on macOS, where CoreAudio mixes in `f32`. A shared device keeps the format above, as its hardware format is the system's to set. A track deeper than the device can take is not played there: the page shows the engine's message, as for any output that does not open.

The WAV does not say the depth, as the [decoder](decoder-formats.md) writes 16 bit audio as 24 bit. So the app sends `depth` with `load`, from the library. Without it (a station, an unknown depth) and for a float WAV the depth of the WAV counts.

The volume, gain and equalizer are applied before the samples are cut to that depth. A stream of 16 or 24 bits on a held device gets TPDF dither (`dither.rs`) on a chunk that does not fit its bits, so the rounding error does not follow the sound. Samples that fit, as bit-perfect output of a track does, stay as they are.

A track of another depth opens the stream again, so two tracks of different depths are not gapless on a held device, as two of different rates are not.

### Tried on Linux

A laptop with an ALC298 codec, PipeWire 1.6.12, cpal 0.18.2, silent files of 2.5 seconds or more, the hardware read from `/proc/asound/card*/pcm*p/sub0/hw_params`:

| Output | File | Hardware | A second process |
|---|---|---|---|
| `alsa:hw:CARD=3,DEV=0` | 44.1 kHz, 16 bit | 44.1 kHz, `S32_LE` | device busy |
| `alsa:hw:CARD=3,DEV=0` | 48 kHz, 24 bit | 48 kHz, `S32_LE` | device busy |
| `alsa:hw:CARD=3,DEV=0` | 96 kHz, 24 bit | refused by the engine: the device does not offer it | |

A `hw:` device can not be asked what it supports while the engine's own stream has it open: cpal answers "The requested device is temporarily busy", and every `load` after the first failed with `playbackFailed`. The engine now keeps the last answer of the device and uses it then (`remembered` in `device.rs`).

On 2026-12-16, the same laptop, the engine run by hand on `alsa:hw:CARD=3,DEV=0`, one process, silent files loaded one after another, `hw_params` read a second after each:

| File | `depth` sent | Hardware |
|---|---|---|
| 44.1 kHz, 24 bit WAV | 16 | 44.1 kHz, `S16_LE` |
| 44.1 kHz, 24 bit WAV | none | 44.1 kHz, `S32_LE` |
| 48 kHz, 16 bit WAV | none | 48 kHz, `S16_LE` |
| 48 kHz, 24 bit WAV | 16 | 48 kHz, `S16_LE` |

So the direct ALSA device gives rate switching and exclusive use with cpal alone. `alsa:default` goes through PipeWire and opened at all three rates, but the default sink was a Bluetooth device, so what the hardware does there is not known. Not tried: audible output, glitches over a long time, unplugging, taking a device that PipeWire is using.

The output device setting marks the `alsa:hw:` ids (and the `exclusive:` ones below) as exclusive, as `hw:` and `plughw:` carry the same name. `plughw:` is not marked, as ALSA may convert there. The mark does not mean bit-perfect: the gain, the equalizer and the volume still change the samples unless [bit-perfect output](native-engine-page.md#bit-perfect-output) is on. The Flatpak cannot reach ALSA, so it lists none.

## Exclusive output on macOS and Windows

**Nothing of this has run on macOS or Windows.** It was type checked for `x86_64-pc-windows-msvc` and `aarch64-apple-darwin` on Linux, CI builds it, and the unit tests cover what does not call the system: the list of entries, the queue, the sample conversion (`wave.rs`) and the period arithmetic.

On these systems every output device is listed twice: as cpal names it, and right after it as `exclusive:<cpal id>` with the same label. The default device (no id) is never exclusive. Because the labels are equal, the app looks a saved device up by name only among devices of its own kind, exclusive or not. The browser's player has no `exclusive:` ids, so with the engine off such a choice plays on the default and the setting says so.

`device.rs` holds the queue (generation, discard, silence on an underrun, the 200 ms tail) for every kind of device; a `Backend` only picks the format and starts a paused stream.

### macOS: hog mode (`hog.rs`)

The engine writes its process id to `kAudioDevicePropertyHogMode` before cpal builds the stream, and reads it back: if another process holds the device, the error says it is in use. Writing the property toggles it, so it is written only when the device is free. It is written back to `-1` when another device is selected, the stream reports its device lost, a stream can not be built, or the engine exits; the system drops it too when a process dies.

cpal 0.18.2 sets the rate of an output device itself when it builds a stream: it first tries to set the physical format to the sample format of the stream (`f32`), and else only `kAudioDevicePropertyNominalSampleRate`. So this happens while the device is held. An integer DAC has no `f32` physical format, so cpal leaves the depth as it is. After the stream is built, `hog.rs` therefore sets `kAudioStreamPropertyPhysicalFormat` of the first output stream to the [depth of the track](#bit-depth-of-a-held-device) (`physical.rs` chooses, among mixable linear PCM formats with the channel count the stream has) and waits up to 2 s until the device reports it. The stream of cpal stays `f32`. The format the device had before the first stream is written back when the device is let go; a killed engine leaves it as it was set.

The format of before is written back when the device is released, which includes quitting or force quitting the app, as the engine then sees its stdin close. An engine that crashes or is killed does not write it back: the system lets go of the device, but it stays at the rate and bit depth of the last track until Audio MIDI Setup or another app changes them.

### Windows: WASAPI exclusive mode (`wasapi.rs`)

cpal opens WASAPI in shared mode only, so this path is the engine's own, with the `windows` crate. The stream is event driven with a buffer of the default device period, on a thread of its own with the "Pro Audio" priority. The format is asked with `IsFormatSupported` over `WAVEFORMATEXTENSIBLE` and chosen by the same `pick` as elsewhere: the [depth of the track](#bit-depth-of-a-held-device) first, in 16 bit, 24 in 32 or packed, 32 bit or `f32`. A buffer that is not aligned (`AUDCLNT_E_BUFFER_SIZE_NOT_ALIGNED`) is opened again with the size the device gives. A device in use and exclusive use turned off in the sound settings have their own messages; any failure of a running stream is `deviceLost`. The device is held while a stream is open, also a paused one.

To check on hardware: the two entries, a second app while a track plays and is paused, the rate and bit depth of the device for 44.1 and 96 kHz files, pause and seek (no stale or missing audio), a USB DAC that only takes 24 bit, unplugging, and on macOS a hogged device that was the system default.

A 16 bit mono or stereo format that the extensible form is refused for is asked again as a plain `WAVEFORMATEX` (`forms`), as some drivers take only that. Not run on a device with such a driver.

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

`devices` is answered by `devices {devices: [{id, label}]}`, empty for the file output. `device {id}` plays on that device from then on, `device` without an `id` on the default one; an id that is not there is an `error` and the old device stays. A loaded track goes on from where it was rendered to, so what was still queued for the old device is skipped. cpal does not tell that a device was plugged in, so the settings ask for the list every 2 s while they show it.

When the stream says that its device is gone, the engine says `deviceLost` and stops playing; `play` opens the same device again, at whatever rate and channel count it has by then, and `device` another one first. Saving the choice and finding it again by its name is the app's.

With the engine on, the page shows the engine's list in the same setting (`devices` is asked when `EngineAudioComponent` mounts, on Chromium's `devicechange` and after `deviceLost`) and sends `device` for the saved choice, found as for the [audio context](audio-context.md). The two players share the one saved choice, but not the ids, and cpal can name a device differently from Chromium, so a choice made with one can show as missing with the other until it is picked again. Matching across the players would need the engine to list what Chromium lists: on Linux cpal lists ALSA devices, and a Bluetooth sink of PipeWire is not among them (2026-12-16). On the Linux laptop above, `device` to `alsa:default` in the middle of a silent file went on at the same position, and an id that is not there left it playing. What was heard and what happens when a device goes: [listening](native-engine-listening.md).
