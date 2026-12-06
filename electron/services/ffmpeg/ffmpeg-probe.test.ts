import path from 'path';
import { EventEmitter } from 'events';
import { PassThrough } from 'stream';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { execFile } from 'child_process';
import { stat } from 'fs/promises';
import { probeFfmpeg } from './ffmpeg-probe';
import { sampleSamples } from './ffmpeg-sample';

vi.mock('child_process', () => ({ execFile: vi.fn() }));
vi.mock('fs/promises', () => ({ stat: vi.fn() }));

const ffmpeg = path.join('/opt', 'ffmpeg', 'ffmpeg');
const header = (library: string) => `ffmpeg version 7.0 Copyright\nlibavcodec     ${library} / ${library}\n`;
const list = (...names: string[]) => `Header:\n ------\n${names.map((name) => ` A....D ${name}  description`).join('\n')}\n`;
const protocols = 'Supported file protocols:\nInput:\n  file\n  pipe\nOutput:\n  file\n';

interface Program {
  library?: string;
  muxers?: string[];
  samples?: Buffer;
  fail?: Error;
}

/** Answers the options that the probe asks of a program */
const program = ({ library = '60. 31.102', muxers = ['wav', 's16le', 's24le', 's32le', 'f32le'], samples = sampleSamples, fail }: Program = {}) => {
  vi.mocked(execFile).mockImplementation(((_file: string, args: string[], _options: unknown, callback: (error: Error | null, out?: Buffer) => void) => {
    const answers: Record<string, string> = {
      '-version': header(library),
      '-decoders': list('flac'),
      '-demuxers': list('flac', 'mov,mp4'),
      '-muxers': list(...muxers),
      '-encoders': list('pcm_s16le', 'pcm_s24le', 'pcm_s32le', 'pcm_f32le'),
      '-protocols': protocols,
    };
    const option = args.find((arg) => arg in answers);
    const resampled = args.includes('-ar');
    callback(fail ?? null, option ? Buffer.from(answers[option]) : Buffer.concat(resampled ? [samples, samples] : [samples]));
    return Object.assign(new EventEmitter(), { stdin: new PassThrough() });
  }) as unknown as typeof execFile);
};

const files = (present: string[]) =>
  vi.mocked(stat).mockImplementation((async (file: string) => {
    if (!present.includes(file)) throw new Error('ENOENT');
    return { isFile: () => true, mode: 0o755, size: 1, mtimeMs: 1 };
  }) as unknown as typeof stat);

const ffprobe = path.join('/opt', 'ffmpeg', process.platform === 'win32' ? 'ffprobe.exe' : 'ffprobe');
// a result is kept by the path, so each test has a path of its own
let counter = 0;
let bin = '';

describe('probeFfmpeg', () => {
  beforeEach(() => {
    vi.mocked(execFile).mockReset();
    counter += 1;
    bin = `${ffmpeg}${counter}`;
    files([bin, ffprobe]);
  });

  it('is usable when it is new enough, has what the pipeline needs and decodes the sample', async () => {
    program();

    expect(await probeFfmpeg(bin)).toEqual(expect.objectContaining({ usable: true, version: '7.0', decoders: ['flac'], demuxers: ['flac', 'mov', 'mp4'] }));
  });

  it('is not usable when the file is missing', async () => {
    expect(await probeFfmpeg(`${ffmpeg}-none`)).toEqual(expect.objectContaining({ usable: false, reason: 'missing' }));
  });

  it('is not usable without an ffprobe in its folder', async () => {
    files([bin]);
    program();

    expect(await probeFfmpeg(bin)).toEqual(expect.objectContaining({ usable: false, reason: 'noFfprobe' }));
  });

  it('is not usable when libavcodec is older than 60.31', async () => {
    program({ library: '60. 30.100' });

    expect(await probeFfmpeg(bin)).toEqual(expect.objectContaining({ usable: false, reason: 'tooOld' }));
  });

  it('names what the pipeline lacks', async () => {
    program({ muxers: ['wav'] });

    expect(await probeFfmpeg(bin)).toEqual(expect.objectContaining({ usable: false, reason: 'lacksFeature', detail: 's16le, s24le, s32le, f32le' }));
  });

  it('is not usable when the sample does not decode to the right samples', async () => {
    program({ samples: Buffer.alloc(sampleSamples.length) });

    expect(await probeFfmpeg(bin)).toEqual(expect.objectContaining({ usable: false, reason: 'wrongSamples' }));
  });

  it('is not usable when it fails to run', async () => {
    program({ fail: new Error('spawn EACCES') });

    expect(await probeFfmpeg(bin)).toEqual(expect.objectContaining({ usable: false, reason: 'noProbe', detail: 'spawn EACCES' }));
  });

  it('asks again only when the size or the modification time changed', async () => {
    program();
    await probeFfmpeg(bin);
    await probeFfmpeg(bin);
    const asked = vi.mocked(execFile).mock.calls.length;
    vi.mocked(stat).mockImplementation((async () => ({ isFile: () => true, mode: 0o755, size: 2, mtimeMs: 1 })) as unknown as typeof stat);
    await probeFfmpeg(bin);

    expect(vi.mocked(execFile).mock.calls.length).toBeGreaterThan(asked);
  });
});

describe('probeFfmpeg of a program of the host', () => {
  afterEach(() => vi.unstubAllEnvs());
  beforeEach(() => {
    vi.mocked(execFile).mockReset();
    vi.stubEnv('FLATPAK_ID', 'org.example.App');
    counter += 1;
    bin = `/home/user/bin/ffmpeg${counter}`;
  });

  it('runs every program through flatpak-spawn --host and does not look at the file', async () => {
    program();

    expect(await probeFfmpeg(bin, true)).toEqual(expect.objectContaining({ usable: true, version: '7.0' }));
    const runs = vi.mocked(execFile).mock.calls.map(([command, args]) => [command, args?.slice(0, 3)]);
    expect(runs).toContainEqual(['flatpak-spawn', ['--host', 'true']]);
    expect(runs).toContainEqual(['flatpak-spawn', ['--host', '--watch-bus', bin]]);
    expect(runs).toContainEqual(['flatpak-spawn', ['--host', '--watch-bus', '/home/user/bin/ffprobe']]);
    expect(stat).not.toHaveBeenCalled();
  });

  it('says which command gives the permission when the host can not be run', async () => {
    program({ fail: new Error('denied') });

    expect(await probeFfmpeg(bin, true)).toEqual(
      expect.objectContaining({ usable: false, reason: 'noHostAccess', detail: expect.stringContaining('--talk-name=org.freedesktop.Flatpak org.example.App') })
    );
  });
});
