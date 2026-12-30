# The output devices the native engine lists

A part of [native-engine-device.md](native-engine-device.md).

On macOS and Windows the list is cpal's. On Linux cpal's ALSA host, which the engine plays through, does not know the outputs of the sound server: a Bluetooth headset was not listed at all, and HDMI ports with no screen were. The list (`linux.rs`) is therefore:

1. The sinks of the sound server (PulseAudio, or `pipewire-pulse`), ids `pulse:<sink name>`, labelled with their description. That is the label Chromium shows, so a saved choice is found by name by either player.
2. The `alsa:hw:` devices, for exclusive use, without the HDMI and DisplayPort ones whose `ELD` control is empty (no screen on the port).

The other ALSA entries (`default`, `front`, `surround51`, `plughw:` and so on) are left out. Without a sound server, or without an ALSA plugin to play on it, the list is ALSA's, less the empty HDMI ports. A choice of an entry that is no longer listed (such as `alsa:plughw:`) shows as missing and plays on the default until picked again.

## How a sink is played on

The engine opens `alsa:pulse` or, where that is not installed, `alsa:pipewire`, with `PULSE_SINK` and `PIPEWIRE_NODE` set to the sink name before each stream is built, as `PULSE_PROP` is for [rate switching](native-engine-device.md#rate-switching-through-the-sound-server). The sinks come from cpal's `pulseaudio` host, a client written in Rust, so nothing more is linked. Playback does not go through that host, as it reads neither variable.

With the `pulseaudio` feature `cpal::default_host()` is the sound server's, so `device.rs` asks for the ALSA host by name.

A Fedora host can have `pipewire-alsa` and no `alsa-plugins-pulseaudio`, so `alsa:pipewire` and no `alsa:pulse`, while the Flatpak has `alsa:pulse`. An engine tested in a sandbox only listed the sinks there and the old ALSA entries in `npm run dev`. To check a system: `tunelle-engine --list-devices` in the environment the app runs in.

## One connection

cpal 0.18.2 does not close the connection of a dropped PulseAudio host. A host for each listing cost 2 threads and 6 file descriptors each time, and the settings list every 2 s. The engine keeps one and makes another only when it stops answering. To check: send `devices` to the engine a few times and watch `Threads` in `/proc/<pid>/status`.

## Tried

2026-12-30, Fedora, PipeWire, a built-in speaker, a Bluetooth speaker over LDAC and six HDMI ports with nothing on them: the list held the two sinks and the analog `hw:` device. A silent file moved between the two sinks with `device`, seen in `pactl list sink-inputs`, and the file descriptors stayed at one number over repeated listing. Not tried: audible output, a screen on HDMI, a sink that goes away while it plays, plain PulseAudio, the built app and the Flatpak.
