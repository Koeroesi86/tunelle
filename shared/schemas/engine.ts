import { z } from 'zod';

// the lines of the audio engine (native/engine, see docs/app/native-engine.md): commands go to its stdin, events come from its stdout

// the commands that need nothing from the app, so the page's reach the engine as they are
const engineControls = [
  z.object({ cmd: z.literal('seek'), seconds: z.number().min(0) }),
  z.object({ cmd: z.literal('volume'), value: z.number().min(0).max(1) }),
  // the factor of the normalization of the track, glided to while playing
  z.object({ cmd: z.literal('gain'), value: z.number().min(0) }),
  z.object({
    cmd: z.literal('equalizer'),
    bands: z.array(z.object({ type: z.enum(['lowshelf', 'peaking', 'highshelf']), frequency: z.number().positive(), gain: z.number() })),
  }),
  z.object({ cmd: z.literal('spectrum') }),
  z.object({ cmd: z.literal('devices') }),
  // without an `id` the default device
  z.object({ cmd: z.literal('device'), id: z.string().optional() }),
  // asks the sound server to run the hardware at the rate of the file, on Linux
  z.object({ cmd: z.literal('matchRate'), on: z.boolean() }),
] as const;

export const engineCommandSchema = z.discriminatedUnion('cmd', [
  // with an `id` the engine asks for the bytes (`need`) in place of opening `path`, of no set `size` for a live stream; with `next` it is queued
  z.object({
    cmd: z.literal('load'),
    path: z.string(),
    id: z.number().int().positive().optional(),
    size: z.number().int().positive().optional(),
    // the bit depth of the track, which its WAV can be wider than
    depth: z.number().int().positive().optional(),
    next: z.object({ gain: z.number().min(0) }).optional(),
  }),
  z.object({ cmd: z.literal('unqueue') }),
  z.object({ cmd: z.literal('play') }),
  z.object({ cmd: z.literal('pause') }),
  z.object({ cmd: z.literal('stop') }),
  ...engineControls,
  z.object({ cmd: z.literal('quit') }),
]);

/** The line before the raw bytes that answer a `need`; `length` is their number */
export const engineDataSchema = z.object({ cmd: z.literal('data'), id: z.number().int(), offset: z.number().int().min(0), length: z.number().int().min(0) });

// the events that the page hears too
const engineNotices = [
  z.object({ event: z.literal('ready') }),
  z.object({
    event: z.literal('loaded'),
    path: z.string(),
    // a live stream has none
    duration: z.number().optional(),
    sampleRate: z.number(),
    channels: z.number(),
    bitsPerSample: z.number(),
    float: z.boolean(),
  }),
  z.object({ event: z.literal('position'), seconds: z.number() }),
  z.object({ event: z.literal('ended') }),
  // the queued track took over; its `loaded` follows
  z.object({ event: z.literal('advanced'), path: z.string() }),
  z.object({ event: z.literal('error'), message: z.string() }),
  // the output or the reading failed while it was to play, so playing stopped
  z.object({ event: z.literal('playbackFailed'), message: z.string() }),
  z.object({ event: z.literal('devices'), devices: z.array(z.object({ id: z.string(), label: z.string() })) }),
  z.object({ event: z.literal('deviceLost') }),
  // the bytes of an `AnalyserNode`, one per frequency bin
  z.object({ event: z.literal('spectrum'), bins: z.array(z.number().int().min(0).max(255)) }),
] as const;

/** The physical format of a device, as the engine reads it from the system */
const deviceFormatSchema = z.object({
  sampleRate: z.number(),
  formatId: z.number().int(),
  formatFlags: z.number().int(),
  bytesPerPacket: z.number().int(),
  framesPerPacket: z.number().int(),
  bytesPerFrame: z.number().int(),
  channels: z.number().int(),
  bits: z.number().int(),
});

/** What the main process keeps for itself: the format a device had before the engine changed it, and that it has it again. See docs/app/native-engine-device.md */
export const engineDeviceFormatSchema = z.discriminatedUnion('event', [
  z.object({ event: z.literal('deviceFormat'), device: z.string(), format: deviceFormatSchema }),
  z.object({ event: z.literal('deviceRestored') }),
]);

export const engineEventSchema = z.discriminatedUnion('event', [
  ...engineNotices,
  z.object({ event: z.literal('need'), id: z.number(), offset: z.number(), bytes: z.number() }),
]);

// what the page tells the player of the main process (ENGINE_COMMAND): tracks by their path, as the page knows them
export const enginePlayerCommandSchema = z.discriminatedUnion('cmd', [
  z.object({ cmd: z.literal('load'), path: z.string(), play: z.boolean() }),
  z.object({ cmd: z.literal('queue'), path: z.string(), gain: z.number().min(0) }),
  z.object({ cmd: z.literal('unqueue') }),
  z.object({ cmd: z.literal('play') }),
  z.object({ cmd: z.literal('pause') }),
  z.object({ cmd: z.literal('stop') }),
  ...engineControls,
]);

// what the page hears (ENGINE_EVENT): `need` is answered in the main process
export const enginePlayerEventSchema = z.discriminatedUnion('event', [
  ...engineNotices,
  z.object({ event: z.literal('loadFailed'), path: z.string() }),
  // the bytes of the current track stopped before its end
  z.object({ event: z.literal('readFailed'), path: z.string() }),
  // the engine ended on its own; the next command starts another one, with nothing loaded
  z.object({ event: z.literal('exited') }),
]);

export type EnginePlayerCommand = z.infer<typeof enginePlayerCommandSchema>;
export type EnginePlayerEvent = z.infer<typeof enginePlayerEventSchema>;
export type EngineControl = Extract<EngineCommand, { cmd: 'seek' | 'volume' | 'gain' | 'equalizer' | 'spectrum' | 'devices' | 'device' | 'matchRate' }>;
export type EngineCommand = z.infer<typeof engineCommandSchema>;
export type EngineEvent = z.infer<typeof engineEventSchema>;
