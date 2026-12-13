import { z } from 'zod';

// the lines of the audio engine (native/engine, see docs/app/native-engine.md): commands go to its stdin, events come from its stdout

export const engineCommandSchema = z.discriminatedUnion('cmd', [
  // with an `id` the engine asks for the bytes (`need`) in place of opening `path`, of no set `size` for a live stream; with `next` it is queued
  z.object({
    cmd: z.literal('load'),
    path: z.string(),
    id: z.number().int().positive().optional(),
    size: z.number().int().positive().optional(),
    next: z.object({ gain: z.number().min(0) }).optional(),
  }),
  z.object({ cmd: z.literal('unqueue') }),
  z.object({ cmd: z.literal('play') }),
  z.object({ cmd: z.literal('pause') }),
  z.object({ cmd: z.literal('stop') }),
  z.object({ cmd: z.literal('seek'), seconds: z.number().min(0) }),
  z.object({ cmd: z.literal('volume'), value: z.number().min(0).max(1) }),
  // the factor of the normalization of the track, glided to while playing
  z.object({ cmd: z.literal('gain'), value: z.number().min(0) }),
  z.object({
    cmd: z.literal('equalizer'),
    bands: z.array(z.object({ type: z.enum(['lowshelf', 'peaking', 'highshelf']), frequency: z.number().positive(), gain: z.number() })),
  }),
  z.object({ cmd: z.literal('devices') }),
  // without an `id` the default device
  z.object({ cmd: z.literal('device'), id: z.string().optional() }),
  z.object({ cmd: z.literal('quit') }),
]);

/** The line before the raw bytes that answer a `need`; `length` is their number */
export const engineDataSchema = z.object({ cmd: z.literal('data'), id: z.number().int(), offset: z.number().int().min(0), length: z.number().int().min(0) });

export const engineEventSchema = z.discriminatedUnion('event', [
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
  z.object({ event: z.literal('need'), id: z.number(), offset: z.number(), bytes: z.number() }),
  z.object({ event: z.literal('position'), seconds: z.number() }),
  z.object({ event: z.literal('ended') }),
  // the queued track took over; its `loaded` follows
  z.object({ event: z.literal('advanced'), path: z.string() }),
  z.object({ event: z.literal('error'), message: z.string() }),
  z.object({ event: z.literal('devices'), devices: z.array(z.object({ id: z.string(), label: z.string() })) }),
  z.object({ event: z.literal('deviceLost') }),
]);

export type EngineCommand = z.infer<typeof engineCommandSchema>;
export type EngineEvent = z.infer<typeof engineEventSchema>;
