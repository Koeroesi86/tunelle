import type { FfmpegStatus } from '@shared/ffmpeg/schema';
import { bundledDecoder, customFfmpegPath, customOnHost } from '../../protocols/ffmpeg-program';
import { probeFfmpeg } from './ffmpeg-probe';
import { readFfmpegState } from './ffmpeg-state';
import { runtimeFfmpeg } from './flatpak-runtime';

const bundledDecoders = () => probeFfmpeg(bundledDecoder().ffmpeg).then((probe) => probe.decoders);

/** What the runtime's ffmpeg adds to the bundled one; only in a Flatpak. A switch that is off is not probed */
const runtimeStatus = async (enabled: boolean): Promise<FfmpegStatus['runtime']> => {
  const runtime = runtimeFfmpeg();
  if (!runtime) return undefined;
  if (!enabled) return { enabled, usable: false, added: [] };
  const [probe, bundled] = await Promise.all([probeFfmpeg(runtime), bundledDecoders()]);
  return { enabled, version: probe.version, usable: probe.usable, reason: probe.reason, added: probe.decoders.filter((decoder) => !bundled.includes(decoder)) };
};

/** What the settings show: the chosen binary, whether it is used and why not, what it adds to the bundled one, the Flatpak runtime's ffmpeg and the records */
export const ffmpegStatus = async (): Promise<FfmpegStatus> => {
  const { path, records, useRuntime } = readFfmpegState();
  const chosen = customFfmpegPath();
  const store = process.windowsStore === true;
  const runtime = await runtimeStatus(useRuntime);
  if (!chosen) return { usable: true, added: [], records, runtime, fromEnvironment: false, store };

  const [probe, bundled] = await Promise.all([probeFfmpeg(chosen, customOnHost()), bundledDecoders()]);
  return {
    path: chosen,
    host: customOnHost(),
    version: probe.version,
    usable: probe.usable,
    reason: probe.reason,
    detail: probe.detail,
    added: probe.decoders.filter((decoder) => !bundled.includes(decoder)),
    records,
    runtime,
    fromEnvironment: path === undefined,
    store,
  };
};
