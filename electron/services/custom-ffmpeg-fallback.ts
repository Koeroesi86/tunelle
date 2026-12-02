import * as fs from 'fs';
import { resolve } from 'path';
import { z } from 'zod';

const getFallbackFile = (folder: string) => resolve(folder, './custom-ffmpeg-fallback.json');

/** A single fallback/failure record */
const recordSchema = z.object({
  codec: z.string(),
  type: z.enum(['fallback', 'failed']),
  count: z.number().int().nonnegative().default(0),
  errorMessage: z.string().optional().nullable(),
});

/** Summary of fallback/failure data */
const schema = z.object({
  records: z.record(recordSchema).default({}),
  currentBinaryPath: z.string().optional(),
}).catch({});

export type FfmpegFallbackRecord = z.infer<typeof recordSchema>;
export type FfmpegFallbackData = z.infer<typeof schema>;

const defaultData: Partial<FfmpegFallbackData> = { records: {}, currentBinaryPath: undefined };

/** Read the fallback/failure tracking data */
export const readCustomFfmpegFallback = (folder: string): FfmpegFallbackData => {
  try {
    return schema.parse(JSON.parse(fs.readFileSync(getFallbackFile(folder), 'utf8')));
  } catch {
    return defaultData as FfmpegFallbackData;
  }
};

/** Save the fallback/failure tracking data */
export const saveCustomFfmpegFallback = (folder: string, change: Partial<FfmpegFallbackData>) =>
  fs.mkdirSync(folder, { recursive: true }),
  fs.writeFileSync(getFallbackFile(folder), JSON.stringify({ ...defaultData, ...change }));

/** Register a new fallback or failure */
export const recordFfmpegEvent = (data: FfmpegFallbackData, codec: string, event: 'fallback' | 'failed', errorMessage?: string): FfmpegFallbackData => {
  return {
    ...data,
    records: {
      ...data.records,
      [codec]: {
        codec,
        type: event,
        count: (data.records[codec]?.count || 0) + 1,
        ...(event === 'failed' && errorMessage ? { errorMessage } : {}),
      },
    },
  };
};

/** Get the fallback/failure summary as a string for display */
export const getFallbackSummaryText = (data: FfmpegFallbackData): string => {
  if (!Object.keys(data.records).length) return 'No failures or fallbacks recorded.';

  let text = '';
  
  const failures = Object.entries(data.records)
    .filter(([_, rec]) => rec.type === 'failed')
    .sort((a, b) => (b[1].count || 0) - (a[1].count || 0));
    
  const fallbacks = Object.entries(data.records)
    .filter(([_, rec]) => rec.type === 'fallback')
    .sort((a, b) => (b[1].count || 0) - (a[1].count || 0));

  if (failures.length > 0) {
    text += '\n**Failures:**\n';
    for (const [codec, record] of failures) {
      const lastError = record.errorMessage ? ` (${record.errorMessage})` : '';
      text += `  • ${codec}: ${record.count} time${record.count === 1 ? '' : 's'}${lastError}\n`;
    }
  }

  if (fallbacks.length > 0) {
    text += '\n**Fallbacks:**\n';
    for (const [codec, record] of fallbacks) {
      text += `  • ${codec}: ${record.count} time${record.count === 1 ? '' : 's'}\n`;
    }
  }

  return text;
};

/** Get only the failures summary */
export const getFailuresSummary = (data: FfmpegFallbackData): string[] => {
  return Object.entries(data.records)
    .filter(([_, rec]) => rec.type === 'failed' && rec.errorMessage)
    .map(([codec, record]) => `${codec}: ${record.errorMessage}`);
};

/** Get only the fallbacks summary */
export const getFallbacksSummary = (data: FfmpegFallbackData): string[] => {
  return Object.entries(data.records)
    .filter(([_, rec]) => rec.type === 'fallback')
    .sort((a, b) => (b[1].count || 0) - (a[1].count || 0))
    .map(([codec, record]) => `${codec}: ${record.count} time(s)`);
};

/** Get the current binary path */
export const getCurrentBinaryPath = (data: FfmpegFallbackData): string | undefined => {
  return data.currentBinaryPath;
};