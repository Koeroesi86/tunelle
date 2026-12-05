import type { FfmpegStatus } from '@shared/ffmpeg/schema';
import { bundledDecoder, customFfmpegPath } from '../../protocols/ffmpeg-program';
import { probeFfmpeg } from './ffmpeg-probe';
import { readFfmpegState } from './ffmpeg-state';

/** What the settings show: the chosen binary, whether it is used and why not, what it adds to the bundled one, and the records */
export const ffmpegStatus = async (): Promise<FfmpegStatus> => {
  const { path, records } = readFfmpegState();
  const chosen = customFfmpegPath();
  if (!chosen) return { usable: true, added: [], records, fromEnvironment: false };

  const [probe, bundled] = await Promise.all([probeFfmpeg(chosen), probeFfmpeg(bundledDecoder().ffmpeg)]);
  return {
    path: chosen,
    version: probe.version,
    usable: probe.usable,
    reason: probe.reason,
    detail: probe.detail,
    added: probe.decoders.filter((decoder) => !bundled.decoders.includes(decoder)),
    records,
    fromEnvironment: path === undefined,
  };
};
