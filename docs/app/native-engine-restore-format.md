# The format of a device after a crash of the engine

On macOS the engine changes the physical format (rate and bit depth) of a held device and writes the old one back when it lets go ([hog mode](native-engine-device.md#macos-hog-mode-hogrs)). An engine that crashes or is killed can not do that, and the device stays at the format of the last track until Audio MIDI Setup or another app changes it.

## How it is given back

- The engine says `deviceFormat` (the device uid and the format of before, as the system describes it: rate, format id and flags, bytes and frames per packet and frame, channels, bits) when it first changes a device, and `deviceRestored` when it has written the format back (`hog.rs`, `protocol.rs`).
- `startEngine` (`electron/services/engine/engine.ts`) keeps the first until the second comes. Neither event reaches the player, and the schema is `engineDeviceFormatSchema` in `shared/schemas/engine.ts`.
- When the process ends with a format still kept, the main process runs `tunelle-engine --restore-format <uid> <json of the format>`, which writes it to the first output stream of the device and ends. The system has let go of the hog by then, as the process died.

## Not verified

Not run on a Mac. The unit tests cover the events (`protocol.rs`) and what the main process does with them (`engine.test.ts`), and `hog.rs` is built only by CI on macOS. To check: play a 96 kHz 24 bit file on a DAC that is left at 44.1 kHz 16 bit, kill the engine (`kill -9`), and read the format of the device in Audio MIDI Setup. A failed write is logged (`engine: cannot restore the format of the device`).
