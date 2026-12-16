// Needs the real ffmpeg: a decode from an offset gives the same samples
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { readWav, toneShare } from '../test-wav';
import { ffmpegProgram } from './ffmpeg-program';
import { cacheFolder } from './cache-folder';

const root = path.resolve(__dirname, '../..');
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'tunelle-windowed-'));

vi.mock('electron', () => ({ app: { isPackaged: false, getAppPath: () => path.join(root, 'out'), getPath: () => temp } }));

let windowedTrack: typeof import('./windowed-track').windowedTrack;

const fixture = (folder: string, name: string) => path.join(root, 'e2e', 'fixtures', folder, name);
const readAll = async (read: AsyncIterable<Buffer>) => {
  const chunks: Buffer[] = [];
  for await (const chunk of read) chunks.push(chunk);
  return Buffer.concat(chunks);
};

const open = async (source: string, codec: string, bitDepth: number | null) => {
  const track = await windowedTrack({ path: source, codec, bitDepth }, new AbortController().signal);
  if (!track) throw new Error(`expected a windowed track for ${source}`);
  return track;
};

/** A read with no window open, so it starts a decode at its first byte */
const readFresh = async (source: string, codec: string, bitDepth: number | null, start: number) => {
  vi.resetModules();
  ({ windowedTrack } = await import('./windowed-track'));
  const track = await open(source, codec, bitDepth);
  return readAll(track.read(start, track.size - 1, new AbortController().signal));
};

/** The samples that one run of ffmpeg gives from the start to the end */
const decodeWhole = (source: string, codec: string) => {
  const raw = ['IEEE_FLOAT', 'MP3', 'OPUS', 'VORBIS'].includes(codec) ? 'f32le' : 's24le';
  return execFileSync(
    ffmpegProgram(),
    ['-nostdin', '-v', 'error', '-fflags', '+bitexact', '-i', source, '-map', '0:a:0', '-c:a', `pcm_${raw}`, '-f', raw, 'pipe:1'],
    { maxBuffer: 64 * 1024 ** 2 }
  );
};

describe('windowedTrack with the real ffmpeg', () => {
  beforeEach(async () => {
    vi.resetModules();
    ({ windowedTrack } = await import('./windowed-track'));
  });
  afterAll(() => fs.rmSync(temp, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

  // one row for each codec of `progressiveCodecs`, and the containers and depths that differ in how they are sought
  it.each([
    ['alac', '1-concert-a.m4a', 'ALAC', null],
    ['flac', '1-concert-a.flac', 'FLAC', null],
    ['flac-hires', '1-concert-a.flac', 'FLAC', 24],
    ['ape', '1-concert-a.ape', "MONKEY'S", null],
    ['wavpack', '1-concert-a.wv', 'WAVPACK', null],
    ['aiff', '1-concert-a.aiff', 'AIFF', null],
    ['aiff', '2-octave-up.aifc', 'AIFF-C', null],
    ['wav', '1-concert-a.wav', 'WAV', null],
    ['rf64', '1-concert-a.wav', 'WAV', null],
    ['w64', '1-concert-a.w64', 'WAV', null],
    ['caf', '1-concert-a.caf', 'CAF', null],
    ['wav-float', '1-concert-a.wav', 'IEEE_FLOAT', null],
    ['mp3', '1-concert-a.mp3', 'MP3', null],
    ['opus', '1-concert-a.opus', 'OPUS', null],
    ['vorbis', '1-concert-a.ogg', 'VORBIS', null],
  ])(
    'serves the %s fixture %s with its final size, and from any offset the samples of the whole decode',
    async (folder, name, codec, bitDepth) => {
      const source = fixture(folder, name);
      const samples = decodeWhole(source, codec);

      const whole = await readFresh(source, codec, bitDepth, 0);

      expect(whole.subarray(44).equals(samples)).toBe(true);
      // frames at the start, at and after a block of 4096, in the middle and near the end, and a byte inside a frame
      const frameSize = bitDepth === 24 ? 6 : 4;
      const frames = samples.length / frameSize;
      for (const offset of [1, 4096, 4097, Math.floor(frames / 2) + 3, frames - 1000].map((frame) => frame * frameSize).concat(100_001)) {
        const part = await readFresh(source, codec, bitDepth, 44 + offset);
        expect(part.equals(samples.subarray(offset)), `from byte ${offset}`).toBe(true);
      }
    },
    60_000
  );

  it('gives a WAV that holds the tone of the file', async () => {
    const track = await open(fixture('alac', '1-concert-a.m4a'), 'ALAC', null);
    const file = path.join(temp, 'alac.wav');
    fs.writeFileSync(file, await readAll(track.read(0, track.size - 1, new AbortController().signal)));

    const decoded = readWav(file);

    expect(Math.round(decoded.seconds)).toBe(6);
    expect(toneShare(decoded.samples, 440, decoded.sampleRate)).toBeGreaterThan(0.9);
  });

  it('writes no copy to the cache', async () => {
    const track = await open(fixture('flac', '2-octave-up.flac'), 'FLAC', null);
    await readAll(track.read(0, track.size - 1, new AbortController().signal));

    expect(fs.existsSync(cacheFolder('whole-decodes'))).toBe(false);
  });

  it('writes the header and the samples of a whole decode for a 5.1 file', async () => {
    const source = path.join(temp, 'surround.flac');
    const whole = path.join(temp, 'surround.wav');
    const sines = [200, 300, 400, 500, 600, 700].map((hertz) => `sin(${hertz}*2*PI*t)/2`).join('|');
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', `aevalsrc=${sines}:c=5.1:d=3`, '-sample_fmt', 's32', source]);
    execFileSync('ffmpeg', ['-v', 'error', '-i', source, '-map_metadata', '-1', '-fflags', '+bitexact', '-c:a', 'pcm_s24le', whole]);
    const expected = fs.readFileSync(whole);

    const track = await open(source, 'FLAC', 24);
    const served = await readAll(track.read(0, track.size - 1, new AbortController().signal));

    expect(served.subarray(20, 60)).toEqual(expected.subarray(20, 60));
    expect(served.subarray(68).equals(expected.subarray(expected.indexOf('data') + 8))).toBe(true);
  });

  it('leaves a codec without an exact length to the whole decode', async () => {
    await expect(
      windowedTrack({ path: fixture('wma', '1-concert-a.wma'), codec: 'WMA', bitDepth: null }, new AbortController().signal)
    ).resolves.toBeUndefined();
  });

  it('leaves an MP3 without a gapless header, whose length is a guess from its size, to the whole decode', async () => {
    const bytes = fs.readFileSync(fixture('mp3', '1-concert-a.mp3'));
    // the first frame holds the header: 4 bytes of frame header and 32 of side information come before `Info`
    const start = bytes.indexOf('Info') - 36;
    const [bitrates, rates] = [
      [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320],
      [44100, 48000, 32000],
    ];
    const length = Math.floor((144 * bitrates[bytes[start + 2] >> 4] * 1000) / rates[(bytes[start + 2] >> 2) & 3]) + ((bytes[start + 2] >> 1) & 1);
    const source = path.join(temp, 'no-header.mp3');
    fs.writeFileSync(source, Buffer.concat([bytes.subarray(0, start), bytes.subarray(start + length)]));

    await expect(windowedTrack({ path: source, codec: 'MP3', bitDepth: null }, new AbortController().signal)).resolves.toBeUndefined();
  });

  it('leaves ALAC in CAF, which says more frames than its decode gives, to the whole decode', async () => {
    await expect(
      windowedTrack({ path: fixture('caf-alac', '1-concert-a.caf'), codec: 'ALAC', bitDepth: null }, new AbortController().signal)
    ).resolves.toBeUndefined();
  });

  it('ends a read early when the request is aborted', async () => {
    const aborted = new AbortController();
    const track = await open(fixture('wavpack', '2-octave-up.wv'), 'WAVPACK', null);
    aborted.abort();

    expect(await readAll(track.read(0, track.size - 1, aborted.signal))).toHaveLength(0);
  });
});
