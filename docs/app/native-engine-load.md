# The native audio engine on a busy machine

Part of [the native audio engine](native-engine.md).

**Symptom:** a station goes silent for seconds, or pops, long after it started, while the computer is busy.

**Cause of the silences:** every byte of a station passes through the main process. A station decodes to 32-bit float, 353 KB a second at 44.1 kHz, so the 512 KiB that the engine held until 2026-12-18 were 1.5 s of it. The rest of the [reserve](native-engine-radio.md) waited in the main process, which a freeze of it did not let through. The engine now holds 2 MiB, which is 6 s.

**How to check:** `npx tsx scripts/engine/station-load.ts [scenario ...]` (Linux, about 80 s a scenario) plays a station that sends in lumps of 2 s on a null sink and counts the silences of 60 s: idle, with two busy processes for each processor (`load`), and with the process that feeds the engine frozen every 8 s (`stall-1s` to `stall-4s`). On a 16 processor laptop, 2026-12-18:

| Scenario | Held 512 KiB | Held 2 MiB |
|---|---|---|
| `stall-2s` | 45 ms of silence | none |
| `stall-3s` | 5.8 s | none |
| `stall-4s` | not measured | 1 s |

A freeze longer than the reserve of the station is still heard.

**Pops are not fixed.** Under `load` there were also gaps of 9 to 20 ms, from none to 18 in a minute, with the same build. Queueing 8 chunks of 1024 frames to the device instead of 4 changed nothing that these runs could tell apart (26 gaps in four runs with 4, 20 with 8). Where they come from is not known. The real-time priority of cpal (its `realtime` feature) is not an answer on Linux as such, as it leaves out the PulseAudio and PipeWire devices of ALSA.
