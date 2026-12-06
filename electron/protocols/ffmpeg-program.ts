import { stat } from 'fs/promises';
import { join } from 'path';
import { app } from 'electron';
import { probeFfmpeg, siblingFfprobe } from '../services/ffmpeg/ffmpeg-probe';
import { readFfmpegState } from '../services/ffmpeg/ffmpeg-state';
import { runtimeFfmpeg } from '../services/ffmpeg/flatpak-runtime';

/** An `ffmpeg` and the `ffprobe` of its folder: a track uses the pair, so the frame counts and the decode agree */
export interface Decoder {
  kind: 'custom' | 'bundled' | 'runtime';
  ffmpeg: string;
  ffprobe: string;
  /** Runs on the host with `flatpak-spawn --host` */
  host: boolean;
}

/** The bundled `ffmpeg` or `ffprobe`: in the resources of the packaged app, in `.cache/ffmpeg` (`npm run ffmpeg`) next to `out/` otherwise. See docs/development/ffmpeg-build.md */
export const ffmpegProgram = (name: 'ffmpeg' | 'ffprobe' = 'ffmpeg') =>
  join(
    app.isPackaged ? join(process.resourcesPath, 'ffmpeg') : join(app.getAppPath(), '..', '.cache', 'ffmpeg', 'install', 'bin'),
    process.platform === 'win32' ? `${name}.exe` : name
  );

export const bundledDecoder = (): Decoder => ({ kind: 'bundled', ffmpeg: ffmpegProgram(), ffprobe: ffmpegProgram('ffprobe'), host: false });

/** What a decoded copy and a probe answer depend on besides the file: the binary, by path, size and modification time. The bundled one and one of the host (not seen by `stat`) have the path only */
export const decoderIdentity = async ({ kind, ffmpeg, host }: Decoder) => {
  const found = kind === 'bundled' || host ? undefined : await stat(ffmpeg).catch(() => undefined);
  return [kind, ffmpeg, found?.size, found?.mtimeMs].join('\0');
};

/** The path of the user; `TUNELLE_FFMPEG` is for tests and counts only when none is set */
export const customFfmpegPath = () => readFfmpegState().path ?? (process.env.TUNELLE_FFMPEG || undefined);

/** Whether the path of the user is on the host */
export const customOnHost = () => readFfmpegState().path !== undefined && readFfmpegState().host;

const usableDecoder = async (kind: Decoder['kind'], ffmpeg: string | undefined, host = false): Promise<Decoder[]> =>
  ffmpeg && (await probeFfmpeg(ffmpeg, host)).usable ? [{ kind, ffmpeg, ffprobe: siblingFfprobe(ffmpeg, host), host }] : [];

/** The ffmpeg of the Flatpak runtime, when the user did not turn it off and it passes the probe */
const runtimeDecoder = () => usableDecoder('runtime', readFfmpegState().useRuntime ? runtimeFfmpeg() : undefined);

/** The decoders in the order they are tried: the binary of the user when it passes the probe, the bundled one, then the Flatpak runtime's. See docs/app/custom-ffmpeg.md */
export const decoders = async (): Promise<Decoder[]> => [
  ...(await usableDecoder('custom', customFfmpegPath(), customOnHost())),
  bundledDecoder(),
  ...(await runtimeDecoder()),
];
