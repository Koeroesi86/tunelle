import { probeTrack } from '../../protocols/probe-audio';
import type { ReadFormat } from './read-audio-format';

/** The formats that `music-metadata` can not read (raw AC-3, E-AC-3, DTS and AMR), read with ffprobe. They have no tags. See docs/app/decoded-formats.md */
export const probedExtensions = ['.ac3', '.eac3', '.dts', '.amr'];

/** The format and the length of a file from ffprobe: it is not read when no ffprobe gives an answer, so the file is not stored while no decoder reads it */
export type ProbedFormat = ReadFormat & { duration?: number };

/** Runs in the main process, as the utility process that reads the tags has no `app` to find ffprobe with */
export const readProbedFile = async (fileName: string): Promise<ProbedFormat> => {
  const probed = await probeTrack(fileName);
  if (!probed) throw new Error(`ffprobe can not read ${fileName}`);
  return { codec: probed.codec ?? undefined, sampleRate: probed.sampleRate, bitrate: probed.bitrate, duration: probed.duration, lossless: false };
};
