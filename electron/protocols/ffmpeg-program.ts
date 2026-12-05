import { join } from 'path';
import { app } from 'electron';
import { probeFfmpeg, siblingFfprobe } from '../services/ffmpeg/ffmpeg-probe';
import { readFfmpegState } from '../services/ffmpeg/ffmpeg-state';

/** An `ffmpeg` and the `ffprobe` of its folder: a track uses the pair, so the frame counts and the decode agree */
export interface Decoder {
  kind: 'custom' | 'bundled';
  ffmpeg: string;
  ffprobe: string;
}

/** The bundled `ffmpeg` or `ffprobe`: in the resources of the packaged app, in `.cache/ffmpeg` (`npm run ffmpeg`) next to `out/` otherwise. See docs/development/ffmpeg-build.md */
export const ffmpegProgram = (name: 'ffmpeg' | 'ffprobe' = 'ffmpeg') =>
  join(
    app.isPackaged ? join(process.resourcesPath, 'ffmpeg') : join(app.getAppPath(), '..', '.cache', 'ffmpeg', 'install', 'bin'),
    process.platform === 'win32' ? `${name}.exe` : name
  );

export const bundledDecoder = (): Decoder => ({ kind: 'bundled', ffmpeg: ffmpegProgram(), ffprobe: ffmpegProgram('ffprobe') });

/** The path of the user; `TUNELLE_FFMPEG` is for tests and counts only when none is set */
export const customFfmpegPath = () => readFfmpegState().path ?? (process.env.TUNELLE_FFMPEG || undefined);

/** The decoders in the order they are tried: the binary of the user when it passes the probe, then the bundled one. See docs/app/custom-ffmpeg.md */
export const decoders = async (): Promise<Decoder[]> => {
  const path = customFfmpegPath();
  const custom = path && (await probeFfmpeg(path)).usable ? [{ kind: 'custom' as const, ffmpeg: path, ffprobe: siblingFfprobe(path) }] : [];
  return [...custom, bundledDecoder()];
};
