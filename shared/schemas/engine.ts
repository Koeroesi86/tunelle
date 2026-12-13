import { z } from 'zod';

// the lines of the audio engine (native/engine, see docs/app/native-engine.md): commands go to its stdin, events come from its stdout

export const engineCommandSchema = z.discriminatedUnion('cmd', [
  z.object({ cmd: z.literal('load'), path: z.string() }),
  z.object({ cmd: z.literal('play') }),
  z.object({ cmd: z.literal('pause') }),
  z.object({ cmd: z.literal('stop') }),
  z.object({ cmd: z.literal('seek'), seconds: z.number().min(0) }),
  z.object({ cmd: z.literal('volume'), value: z.number().min(0).max(1) }),
  z.object({ cmd: z.literal('quit') }),
]);

export const engineEventSchema = z.discriminatedUnion('event', [
  z.object({ event: z.literal('ready') }),
  z.object({
    event: z.literal('loaded'),
    path: z.string(),
    duration: z.number(),
    sampleRate: z.number(),
    channels: z.number(),
    bitsPerSample: z.number(),
    float: z.boolean(),
  }),
  z.object({ event: z.literal('position'), seconds: z.number() }),
  z.object({ event: z.literal('ended') }),
  z.object({ event: z.literal('error'), message: z.string() }),
]);

export type EngineCommand = z.infer<typeof engineCommandSchema>;
export type EngineEvent = z.infer<typeof engineEventSchema>;
