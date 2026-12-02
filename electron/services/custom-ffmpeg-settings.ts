import * as fs from 'fs';
import { resolve } from 'path';
import { z } from 'zod';

const getSettingsFile = (folder: string) => resolve(folder, './custom-ffmpeg.json');

/** The settings for the custom ffmpeg binary */
const settingsSchema = z.object({
  /** Path to the user's chosen ffmpeg binary (undefined when none is set) */
  path: z.string().optional(),
  /** Whether Flatpak runtime codecs are enabled (only used in Flatpak builds) */
  flatpakRuntimeCodecs: z.boolean().default(false),
}).catch({});

export type CustomFfmpegSettings = z.infer<typeof settingsSchema>;

/** Default settings for the custom ffmpeg */
const defaultSettings: Partial<CustomFfmpegSettings> = {
  path: undefined,
};

/** Read the custom ffmpeg settings from file; returns defaults when none exist */
export const readCustomFfmpegSettings = (folder: string): CustomFfmpegSettings => {
  try {
    return settingsSchema.parse(JSON.parse(fs.readFileSync(getSettingsFile(folder), 'utf8')));
  } catch {
    return defaultSettings as CustomFfmpegSettings;
  }
};

/** Save the custom ffmpeg settings to file */
export const saveCustomFfmpegSettings = (folder: string, change: Partial<CustomFfmpegSettings>) =>
  fs.mkdirSync(folder, { recursive: true }),
  fs.writeFileSync(getSettingsFile(folder), JSON.stringify({ ...defaultSettings, ...change }));

/** Reset the custom ffmpeg setting to defaults (remove user choice) */
export const resetCustomFfmpegSettings = (): Partial<CustomFfmpegSettings> => defaultSettings;