import { stat } from 'fs/promises';
import type { Format } from './pcm-encoder';
import { probeFormat } from './probe-audio';

/** The answers kept for the files that were asked about: the oldest goes first, as the maps would grow with every file that is played */
const maxFormats = 500;
/** A file that ffprobe could not read is not asked about again for this long, as Chromium reads a track in many ranges */
const retryAfterMs = 10_000;
const formats = new Map<string, Format>();
const unreadable = new Map<string, number>();

const remember = <Value>(map: Map<string, Value>, key: string, value: Value) => {
  map.set(key, value);
  if (map.size > maxFormats) map.delete(map.keys().next().value ?? '');
};

/**
 * The format of a downloaded track, probed once for each file and not for every range of it; no codec, so the file plays as it is, when ffprobe
 * can not read it. See docs/app/decoder-sources.md
 */
export const downloadedFormat = async (path: string): Promise<Format> => {
  const stats = await stat(path).catch(() => undefined);
  const key = `${path}\0${stats?.ino}\0${stats?.size}`;
  const known = formats.get(key);
  if (known) return known;
  if (!stats || Date.now() - (unreadable.get(key) ?? -retryAfterMs) < retryAfterMs) return { codec: null, bitDepth: null };

  const found = await probeFormat(path, null);
  if (!found) remember(unreadable, key, Date.now());
  if (!found) return { codec: null, bitDepth: null };
  const format = { codec: found.codec, bitDepth: found.bitDepth };
  remember(formats, key, format);
  return format;
};
