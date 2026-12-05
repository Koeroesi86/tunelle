import { execFile } from 'child_process';
import { logError } from '../utils/log-error';
import { probeFfmpeg } from '../services/ffmpeg/ffmpeg-probe';
import { customFfmpegPath, ffmpegProgram } from './ffmpeg-program';

const listDecoders = () =>
  new Promise<string>((resolve, reject) => {
    execFile(ffmpegProgram(), ['-hide_banner', '-decoders'], { windowsHide: true, timeout: 20000 }, (error, stdout) =>
      error ? reject(error) : resolve(stdout)
    );
  });

let listed: Promise<string> | undefined;

const bundledHas = async (name: string) => {
  listed ??= listDecoders().catch((error: unknown) => {
    logError(error);
    listed = undefined;
    return '';
  });
  // a line is the flags, the name and the description
  return (await listed).split('\n').some((line) => line.trim().split(/\s+/)[1] === name);
};

/** Whether the binary of the user, when it passes the probe, or else the bundled ffmpeg lists the decoder; the bundled one is asked once, and again while it can not run. See docs/app/custom-ffmpeg.md */
export const hasDecoder = async (name: string) => {
  const path = customFfmpegPath();
  const custom = path ? (await probeFfmpeg(path)).decoders.includes(name) : false;
  return custom || bundledHas(name);
};
