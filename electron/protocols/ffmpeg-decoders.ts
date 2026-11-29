import { execFile } from 'child_process';
import { logError } from '../utils/log-error';
import { ffmpegProgram } from './ffmpeg-program';

const listDecoders = () =>
  new Promise<string>((resolve, reject) => {
    execFile(ffmpegProgram(), ['-hide_banner', '-decoders'], { windowsHide: true, timeout: 20000 }, (error, stdout) =>
      error ? reject(error) : resolve(stdout)
    );
  });

let listed: Promise<string> | undefined;

/** Whether the bundled ffmpeg lists the decoder, asked once; false while it can not run, and then asked again. See docs/development/ffmpeg-build.md */
export const hasDecoder = async (name: string) => {
  listed ??= listDecoders().catch((error: unknown) => {
    logError(error);
    listed = undefined;
    return '';
  });
  // a line is the flags, the name and the description
  return (await listed).split('\n').some((line) => line.trim().split(/\s+/)[1] === name);
};
