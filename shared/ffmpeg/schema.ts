import { z } from 'zod';

/** A codec that fell back to another decoder or failed to decode, kept across restarts. See docs/app/custom-ffmpeg.md */
export const ffmpegRecordSchema = z.object({
  codec: z.string(),
  kind: z.enum(['fallback', 'failed']),
  count: z.number().int().positive(),
  tracks: z.array(z.string()),
  lastError: z.string().optional(),
});

/** Why a binary is not used; the page words each in its language */
const ffmpegReasonSchema = z.enum(['missing', 'notExecutable', 'noProbe', 'tooOld', 'lacksFeature', 'wrongSamples', 'noFfprobe', 'timeout', 'noHostAccess']);

/** The ffmpeg of the Flatpak runtime: only in a Flatpak, and whether the user allows it */
const ffmpegRuntimeSchema = z.object({
  enabled: z.boolean(),
  version: z.string().optional(),
  usable: z.boolean(),
  reason: ffmpegReasonSchema.optional(),
  /** The decoders of the runtime's ffmpeg that the bundled one does not have */
  added: z.array(z.string()),
});

/** What the settings show of the chosen binary, sent by the main process; the page never sends a path */
export const ffmpegStatusSchema = z.object({
  path: z.string().optional(),
  /** The program is on the host and runs through `flatpak-spawn` */
  host: z.boolean().optional(),
  version: z.string().optional(),
  usable: z.boolean(),
  reason: ffmpegReasonSchema.optional(),
  detail: z.string().optional(),
  /** The decoders of the chosen binary that the bundled one does not have */
  added: z.array(z.string()),
  records: z.array(ffmpegRecordSchema),
  /** The ffmpeg of the Flatpak runtime; absent outside a Flatpak */
  runtime: ffmpegRuntimeSchema.optional(),
  /** The environment variable of the tests sets the path, not the user */
  fromEnvironment: z.boolean(),
  /** The Microsoft Store build: the policy lets the app not offer to download or install ffmpeg, so the page shows no way to get one */
  store: z.boolean(),
});

/** An ffmpeg that the search found on the system and probed; the user chooses one by its number */
const detectedFfmpegSchema = z.object({
  path: z.string(),
  version: z.string().optional(),
  usable: z.boolean(),
  reason: ffmpegReasonSchema.optional(),
  added: z.array(z.string()),
});

/** What a search answers: the programs, or in a Flatpak that may not run host programs the command that allows it */
export const ffmpegDetectionSchema = z.object({
  detected: z.array(detectedFfmpegSchema),
  hostCommand: z.string().optional(),
});

export type DetectedFfmpeg = z.infer<typeof detectedFfmpegSchema>;
export type FfmpegDetection = z.infer<typeof ffmpegDetectionSchema>;
export type FfmpegRecord = z.infer<typeof ffmpegRecordSchema>;
export type FfmpegReason = z.infer<typeof ffmpegReasonSchema>;
export type FfmpegStatus = z.infer<typeof ffmpegStatusSchema>;
