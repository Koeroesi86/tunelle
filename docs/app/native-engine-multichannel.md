# Multichannel output of the native audio engine

A part of [native-engine.md](native-engine.md), for [#869](https://github.com/Koeroesi86/tunelle/issues/869).

## When a file keeps its channels

A file of 4 (quad), 6 (5.1) or 8 (7.1) channels is opened with that count when the device has exactly it. Every other case is [mixed to two](native-engine.md#channels-and-rate), as are files of 3, 5 and 7 channels.

"The device has it" is only trusted where the counts it reports are those of its speakers:

- ALSA `hw:` devices and the `exclusive:` entries of macOS and Windows.
- Shared devices of macOS and Windows.

On Linux the sound servers (`alsa:default`, `pipewire`, `pulse`) take any count whatever they play to, so there the engine keeps its stereo mix, also with a 5.1 system behind them. The plugins `plughw:` and `surround51:` are treated the same way.

A stream of more than two channels is not kept for a following track of another count: it opens again, so that change is not gapless.

## Channel order

The engine keeps the order of the WAV (FL FR FC LFE BL BR SL SR). ALSA has the back pair before the centre, so `to_alsa_order` in `device.rs` swaps them for 5.1 and 7.1. WASAPI exclusive gets the matching channel mask. The layout is taken from the count alone: a 4.0 file (FL FR FC BC) would be played as quad.

## What was checked

2026-12-16, Linux, PipeWire: a 5.1 WAV with a tone of its own in each channel, played into a 5.1 null sink and recorded with `parec`; every tone arrived on its speaker. The engine keeps such a device in stereo, so this was a temporary build with that condition removed: it shows the order, not the choice of the device.

Not tried: any multichannel hardware, 8 channels, macOS, Windows. To check on them:

- A 5.1 and a 7.1 file with a tone per channel on an AV receiver over HDMI.
- macOS: an interface with six or more outputs that are not a surround set would get the centre on its third output.
- Windows: shared mode sends no channel mask (cpal), and a driver that wants the side mask `0x60F` for 5.1 is refused in exclusive mode and gets stereo.
