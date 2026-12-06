import { readFileSync, writeFileSync, mkdirSync } from 'fs';
import { resolve } from 'path';
import { z } from 'zod';
import { ffmpegRecordSchema, type FfmpegRecord } from '@shared/ffmpeg/schema';

/** The most tracks that a record names, the newest last */
const maxTracks = 20;

const stateSchema = z
  .object({
    path: z.string().min(1).optional().catch(undefined),
    /** The path is on the host and runs with `flatpak-spawn --host` */
    host: z.boolean().catch(false),
    records: z.array(ffmpegRecordSchema).catch([]),
    useRuntime: z.boolean().catch(true),
  })
  .catch({ path: undefined, host: false, records: [], useRuntime: true });

export type FfmpegState = z.infer<typeof stateSchema>;

const getFile = () => resolve(global._appDataPath, './custom-ffmpeg.json');

let current: FfmpegState | undefined;

/** The choice of the user and the records, in a file of the main process of its own (not the settings that the page saves); the defaults when it is missing or unreadable */
export const readFfmpegState = (): FfmpegState => {
  if (current) return current;
  try {
    current = stateSchema.parse(JSON.parse(readFileSync(getFile(), 'utf8')));
  } catch {
    current = stateSchema.parse(undefined);
  }
  return current;
};

const save = (state: FfmpegState) => {
  current = state;
  mkdirSync(global._appDataPath, { recursive: true });
  writeFileSync(getFile(), JSON.stringify(state));
};

/** A new binary starts with no records: they described the one before */
export const chooseFfmpegPath = (path: string, host = false) => save({ ...readFfmpegState(), path, host, records: [] });

export const resetFfmpegPath = () => save({ ...readFfmpegState(), path: undefined, host: false, records: [] });

export const clearFfmpegRecords = () => save({ ...readFfmpegState(), records: [] });

/** Whether the ffmpeg of the Flatpak runtime may be used after the bundled one; it does not touch the records */
export const setUseRuntime = (useRuntime: boolean) => save({ ...readFfmpegState(), useRuntime });

/** Counts one more event of the codec and keeps the track and the last error */
export const recordFfmpegEvent = (kind: FfmpegRecord['kind'], codec: string, track: string, error?: string) => {
  const state = readFfmpegState();
  const found = state.records.find((record) => record.kind === kind && record.codec === codec);
  const tracks = [...(found?.tracks ?? []).filter((name) => name !== track), track].slice(-maxTracks);
  const record = { codec, kind, count: (found?.count ?? 0) + 1, tracks, lastError: error ?? found?.lastError };
  save({ ...state, records: [...state.records.filter((other) => other !== found), record] });
};
