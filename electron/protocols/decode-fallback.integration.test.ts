// Needs the real ffmpeg and real processes: a binary that fails, one that hangs and one that is not there, with the bundled one after it, which a unit test with a fake spawn can not show (the WAV that comes out, the child that is killed)
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';

const root = path.resolve(__dirname, '../..');
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'tunelle-fallback-'));
const bin = path.join(root, '.cache', 'ffmpeg', 'install', 'bin');

vi.mock('electron', () => ({ app: { isPackaged: false, getAppPath: () => path.join(root, 'out'), getPath: () => temp } }));
// a hung binary is given up after a second, not after a minute and the length of the track
vi.mock('./decode-policy', async (importOriginal) => ({ ...(await importOriginal<typeof import('./decode-policy')>()), decodeLimitMs: () => 1000 }));

const { playableFile } = await import('./decoded-track');
const { readFfmpegState } = await import('../services/ffmpeg/ffmpeg-state');
const { missingCodecDecoders } = await import('../services/ffmpeg/missing-decoders');
const { readWav } = await import('../test-wav');

const flac = { path: path.join(root, 'e2e', 'fixtures', 'flac', '1-concert-a.flac'), codec: 'FLAC', bitDepth: 24, duration: 6 };
const aac = { path: path.join(root, 'e2e', 'fixtures', 'aac', '1-concert-a.m4a'), codec: 'AAC', bitDepth: null, duration: 6 };

/** A folder with an `ffmpeg` that does what `onFile` says when it is given a file to read (the probe reads from a pipe, and goes to the bundled one), and the bundled `ffprobe` */
const binaryFolder = (name: string, onFile: string) => {
  const folder = path.join(temp, name);
  fs.mkdirSync(folder);
  fs.symlinkSync(path.join(bin, 'ffprobe'), path.join(folder, 'ffprobe'));
  const script = [
    '#!/bin/sh',
    'previous=""',
    'for argument in "$@"; do',
    '  case "$previous$argument" in -ipipe:*) ;; -i*) ' + onFile + ' ;; esac',
    '  previous="$argument"',
    'done',
    `exec "${path.join(bin, 'ffmpeg')}" "$@"`,
  ].join('\n');
  fs.writeFileSync(path.join(folder, 'ffmpeg'), script, { mode: 0o755 });
  return path.join(folder, 'ffmpeg');
};

const fallbacks = () => readFfmpegState().records.filter(({ kind }) => kind === 'fallback');

describe.skipIf(process.platform === 'win32')('the decode with a binary of the user that does not decode', () => {
  let failing = '';
  let hanging = '';
  let same = '';
  let baseline: Buffer;

  beforeAll(async () => {
    global._appDataPath = temp;
    failing = binaryFolder('failing', 'echo "Decoder broke" >&2; exit 1');
    hanging = binaryFolder('hanging', 'exec sleep 600');
    // the bundled build at another path: a different binary that gives the very same samples
    same = binaryFolder('same', ':');
    const bundled = await playableFile(flac, new AbortController().signal);
    baseline = readWav(bundled ?? 'missing').pcm;
  });

  // the ffmpeg of a Flatpak runtime is a third decoder, which this test does not mean (the stubs end with each test)
  beforeEach(() => vi.stubEnv('FLATPAK_ID', ''));

  afterAll(() => fs.rmSync(temp, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

  it('decodes the same samples with a copy of the bundled build as the first binary', async () => {
    vi.stubEnv('TUNELLE_FFMPEG', same);
    const file = await playableFile({ ...flac, duration: 7 }, new AbortController().signal);

    expect(baseline.length).toBeGreaterThan(0);
    expect(readWav(file ?? 'missing').pcm.equals(baseline)).toBe(true);
    expect(fallbacks()).toEqual([]);
  });

  it('goes on with the bundled build when the first binary ends with an error, and records it', async () => {
    vi.stubEnv('TUNELLE_FFMPEG', failing);
    const file = await playableFile({ ...flac, duration: 8 }, new AbortController().signal);

    expect(readWav(file ?? 'missing').pcm.equals(baseline)).toBe(true);
    expect(fallbacks()).toEqual([expect.objectContaining({ codec: 'FLAC', count: 1, lastError: expect.stringContaining('Decoder broke') })]);
  });

  it('goes on with the bundled build when the first binary does not end, after the limit', async () => {
    vi.stubEnv('TUNELLE_FFMPEG', hanging);
    const started = Date.now();
    const file = await playableFile({ ...flac, duration: 9 }, new AbortController().signal);

    expect(readWav(file ?? 'missing').pcm.equals(baseline)).toBe(true);
    expect(Date.now() - started).toBeLessThan(30_000);
    expect(fallbacks()).toEqual([expect.objectContaining({ codec: 'FLAC', count: 2 })]);
  });

  it('plays nothing and names the codec when no binary has its decoder', async () => {
    vi.stubEnv('TUNELLE_FFMPEG', same);

    expect(await playableFile(aac, new AbortController().signal)).toBeUndefined();
    expect(Object.keys(await missingCodecDecoders())).toContain('AAC');
  });
});
