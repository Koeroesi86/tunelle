# The native audio engine on a busy machine

Part of [the native audio engine](native-engine.md).

**Symptom:** a station goes silent for seconds, or pops, long after it started, while the computer is busy.

**Cause of the silences:** every byte of a station passes through the main process. A station decodes to 32-bit float, 353 KB a second at 44.1 kHz, so the 512 KiB that the engine held until 2026-12-18 were 1.5 s of it. The rest of the [reserve](native-engine-radio.md) waited in the main process, which a freeze of it did not let through. The engine now holds 6 s of the track by the byte rate of its header, between 2 MiB (6 s of such a station) and 12 MiB, as 2 MiB of a 192 kHz, 24 bit track were 1.8 s.

**How to check:** `npx tsx scripts/engine/station-load.ts [scenario ...]` (Linux, about 80 s a scenario) plays a station that sends in lumps of 2 s on a null sink and counts the silences of 60 s: idle, with two busy processes for each processor (`load`), and with the process that feeds the engine frozen every 8 s (`stall-1s` to `stall-4s`). On a 16 processor laptop, 2026-12-18:

| Scenario | Held 512 KiB | Held 2 MiB |
|---|---|---|
| `stall-2s` | 45 ms of silence | none |
| `stall-3s` | 5.8 s | none |
| `stall-4s` | not measured | 1 s |

A freeze longer than the reserve of the station is still heard.

**Cause of the pops (Linux):** the ALSA plugin of PulseAudio asked the sound server for 512 samples at a time, 12 ms at 44.1 kHz (`node.latency` in `pactl list sink-inputs`), and under `load` that was missed: gaps of 9 to 20 ms, up to 78 in a minute. The engine ran out of queued audio no more often in a run with gaps than in one without, so queueing more to the device changes nothing. `paplay`, which asks for 186 ms, had no gap under the same load. The app now starts the engine with `PULSE_LATENCY_MSEC=100` (20 ms at a time), unless the variable is set already. Five pairs of `load` runs, 2026-12-18: 16 gaps without it, none with it.

The real-time priority of cpal (its `realtime` feature) is not an answer on Linux as such, as it leaves out the PulseAudio and PipeWire devices of ALSA.
