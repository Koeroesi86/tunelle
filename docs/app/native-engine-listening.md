# Listening to the native audio engine, and losing its device

What was heard and tried with the [native engine](native-engine.md) on a sound device, as opposed to the file output that the tests read. The device output is in [native-engine-device.md](native-engine-device.md).

## Heard

2026-12-17, Linux: the maintainer played with the engine on in `npm run dev` and in the released version and heard nothing wrong. That is all that was written down: which device (ALSA direct, PipeWire, Bluetooth), and whether gapless, seek, pause, a change of device and an unplug were each tried, was not. The listening test of [#843](https://github.com/Koeroesi86/tunelle/issues/843) stays open for those.

## Unplugging

Tried on 2026-12-17 on a laptop with PipeWire, with the engine run by hand (`--output device`, `PULSE_SINK` and `PIPEWIRE_NODE` on a null sink made with `pactl load-module module-null-sink`) and a 60 s stereo WAV:

- `pactl unload-module` of the sink 3 s into the track, which is the nearest to taking a device away that needs no hardware.
- Result: no `deviceLost` and no `error`. Playing went on, the positions kept coming (9 s in 9 s), and `play` again changed nothing. PipeWire moved the stream of the engine to the default sink, so the ALSA stream never failed.
- So `deviceLost` is not reached by removing a device of the sound server. It is by a stream that the driver ends, as a USB DAC pulled out of a direct `hw:` device does. That has not been tried, as there was no such device.

Symptom if it is checked again: the engine keeps playing after the device is gone and no `deviceLost` shows on the page. Cause: the sound server re-routes. How to check: the commands above, then read the events with `grep -v position`.

## Not tried

- A Bluetooth sink, and the engine on a device that PipeWire is using at the time.
- A USB DAC pulled out of an ALSA `hw:` device while a track plays (the `deviceLost` path).
- A soak run on a real device: the one on a null sink is in [the soak run](../development/soak-run.md#the-native-engine), and has no hardware underruns.
