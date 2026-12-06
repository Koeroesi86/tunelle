import { execFile } from 'child_process';
import { stat } from 'fs/promises';
import { dirname, join, posix } from 'path';
import type { FfmpegReason } from '@shared/ffmpeg/schema';
import { sampleFlac, sampleSamples } from './ffmpeg-sample';
import { isNewEnough, parseInputProtocols, parseNames, parseVersion } from './ffmpeg-parse';
import { inputSafety } from './ffmpeg-safety';
import { hostPermissionCommand } from '@shared/ffmpeg/host-permission';
import { canRunOnHost, launch } from './host-launch';

/** The time that a listing and the sample decode may take; `-version` of a program that is not ffmpeg answers at once or never */
const probeTimeoutMs = 20_000;

/** What the pipeline needs of a binary besides the decoders of the formats: the WAV and the raw PCM muxers, the PCM encoders and the `file` and `pipe` protocols */
const required = {
  muxers: ['wav', 's16le', 's24le', 's32le', 'f32le'],
  encoders: ['pcm_s16le', 'pcm_s24le', 'pcm_s32le', 'pcm_f32le'],
  protocols: ['file', 'pipe'],
  decoders: ['flac'],
};

export interface FfmpegProbe {
  usable: boolean;
  reason?: FfmpegReason;
  detail?: string;
  version?: string;
  decoders: string[];
  demuxers: string[];
}

const unusable = (reason: FfmpegReason, detail?: string, version?: string): FfmpegProbe => ({
  usable: false,
  reason,
  detail,
  version,
  decoders: [],
  demuxers: [],
});

const exeName = (name: string) => (process.platform === 'win32' ? `${name}.exe` : name);

/** `ffprobe` of the folder of the chosen `ffmpeg`; a program of the host is a path of the Linux host, whatever system the app runs on */
export const siblingFfprobe = (ffmpeg: string, host: boolean) =>
  host ? posix.join(posix.dirname(ffmpeg), 'ffprobe') : join(dirname(ffmpeg), exeName('ffprobe'));

const run = (program: string, args: string[], host: boolean, input?: Buffer) =>
  new Promise<Buffer>((resolve, reject) => {
    const [command, commandArgs] = launch(program, args, host);
    const child = execFile(
      command,
      commandArgs,
      { windowsHide: true, timeout: probeTimeoutMs, maxBuffer: 64 * 1024 ** 2, encoding: 'buffer' },
      (error, stdout) => (error ? reject(error) : resolve(stdout))
    );
    // a program that ends before it reads its input closes the pipe: the exit code tells
    child.stdin?.on('error', () => undefined);
    child.stdin?.end(input);
  });

const text = (program: string, args: string[], host: boolean) => run(program, ['-hide_banner', ...args], host).then((output) => output.toString());

const isExecutable = (mode: number) => process.platform === 'win32' || (mode & 0o111) !== 0;

const missingFrom = (names: string[], wanted: string[]) => wanted.filter((name) => !names.includes(name));

/** Decodes the sample and checks the samples, and that `-ar` resamples (DSD needs it) */
const decodesSample = async (ffmpeg: string, host: boolean) => {
  const args = ['-v', 'error', ...inputSafety('flac'), '-f', 'flac', '-i', 'pipe:0', '-map', '0:a:0'];
  const exact = await run(ffmpeg, [...args, '-f', 's16le', 'pipe:1'], host, sampleFlac);
  const resampled = await run(ffmpeg, [...args, '-ar', '16000', '-f', 's16le', 'pipe:1'], host, sampleFlac);
  return exact.equals(sampleSamples) && resampled.length === sampleSamples.length * 2;
};

/** What is wrong with the file before any program is run, if anything */
const checkFile = async (ffmpeg: string) => {
  const found = await stat(ffmpeg).catch(() => undefined);
  if (!found?.isFile()) return unusable('missing');
  if (!isExecutable(found.mode)) return unusable('notExecutable');
  const hasFfprobe = (await stat(siblingFfprobe(ffmpeg, false)).catch(() => undefined))?.isFile();
  return hasFfprobe ? undefined : unusable('noFfprobe');
};

const inspect = async (ffmpeg: string, host: boolean): Promise<FfmpegProbe> => {
  const parsed = parseVersion(await text(ffmpeg, ['-version'], host));
  if (!parsed.version) return unusable('noProbe');
  if (!isNewEnough(parsed)) return unusable('tooOld', parsed.version, parsed.version);

  const [decoders, demuxers, muxers, encoders, protocols] = await Promise.all(
    ['-decoders', '-demuxers', '-muxers', '-encoders', '-protocols'].map((option) => text(ffmpeg, [option], host))
  );
  const names = { decoders: parseNames(decoders), muxers: parseNames(muxers), encoders: parseNames(encoders), protocols: parseInputProtocols(protocols) };
  const missing = [
    ...missingFrom(names.muxers, required.muxers),
    ...missingFrom(names.encoders, required.encoders),
    ...missingFrom(names.protocols, required.protocols),
    ...missingFrom(names.decoders, required.decoders),
  ];
  if (missing.length > 0) return unusable('lacksFeature', missing.join(', '), parsed.version);
  if (!(await decodesSample(ffmpeg, host))) return unusable('wrongSamples', undefined, parsed.version);
  await text(siblingFfprobe(ffmpeg, host), ['-version'], host);

  return { usable: true, version: parsed.version, decoders: names.decoders, demuxers: parseNames(demuxers) };
};

/** A program that did not run: execFile sets `killed` when the time limit ended it */
const failure = (error: unknown) => {
  if (error instanceof Error && 'killed' in error && error.killed) return unusable('timeout');
  return unusable('noProbe', error instanceof Error ? error.message : undefined);
};

/** A program of the host is not seen by `stat`: it needs the permission, and a missing file shows as a program that does not answer */
const probeOnHost = async (ffmpeg: string): Promise<FfmpegProbe> =>
  (await canRunOnHost()) ? inspect(ffmpeg, true).catch(failure) : unusable('noHostAccess', hostPermissionCommand(process.env.FLATPAK_ID));

const probeUncached = async (ffmpeg: string, host: boolean): Promise<FfmpegProbe> =>
  host ? probeOnHost(ffmpeg) : ((await checkFile(ffmpeg)) ?? inspect(ffmpeg, false).catch(failure));

const probed = new Map<string, Promise<FfmpegProbe>>();

/** What the binary can do, asked again when its size or its modification time changed. A binary that fails any check is not used at all. See docs/app/custom-ffmpeg.md */
export const probeFfmpeg = async (ffmpeg: string, host = false): Promise<FfmpegProbe> => {
  const found = host ? undefined : await stat(ffmpeg).catch(() => undefined);
  const key = `${host}\n${ffmpeg}\n${found?.size}\n${found?.mtimeMs}`;
  const known = probed.get(key) ?? probeUncached(ffmpeg, host);
  probed.set(key, known);
  return known;
};
