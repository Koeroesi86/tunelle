import { execFile } from 'child_process';
import { logError } from '../utils/log-error';
import { probeFfmpeg } from '../services/ffmpeg/ffmpeg-probe';
import { readFfmpegState } from '../services/ffmpeg/ffmpeg-state';
import { runtimeFfmpeg } from '../services/ffmpeg/flatpak-runtime';
import { customFfmpegPath, customOnHost, ffmpegProgram } from './ffmpeg-program';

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

/** Whether a binary that passes the probe lists the decoder (the probe of a binary that fails has none) */
const probedHas = async (path: string | undefined, name: string, host = false) => (path ? (await probeFfmpeg(path, host)).decoders.includes(name) : false);

/** Whether the binary of the user or the Flatpak runtime's ffmpeg, when they pass the probe, or else the bundled ffmpeg lists the decoder; the bundled one is asked once, and again while it can not run. See docs/app/custom-ffmpeg.md */
export const hasDecoder = async (name: string) => {
  const runtime = readFfmpegState().useRuntime ? runtimeFfmpeg() : undefined;
  return (await probedHas(customFfmpegPath(), name, customOnHost())) || (await bundledHas(name)) || probedHas(runtime, name);
};
