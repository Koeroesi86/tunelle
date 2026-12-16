// Needs the real ffmpeg and a file system that holds a file of 4.6 GB with holes: a window that ffmpeg is started again for after its rest, and a seek past 4 GiB
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { toneShare } from '../test-wav';
import { ffmpegProgram } from './ffmpeg-program';

const root = path.resolve(__dirname, '../..');
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'tunelle-windowed-long-'));

vi.mock('electron', () => ({ app: { isPackaged: false, getAppPath: () => path.join(root, 'out'), getPath: () => temp } }));

// the real `spawn`, counted, so the test can tell that a rest stopped ffmpeg and a read started it again
const { decodes } = vi.hoisted(() => ({ decodes: [] as string[][] }));
vi.mock('child_process', async (importOriginal) => {
  const actual = await importOriginal<typeof import('child_process')>();
  const spawn = (...args: Parameters<typeof actual.spawn>) => {
    decodes.push(Array.from(args[1] ?? []));
    return actual.spawn(...args);
  };
  return { ...actual, spawn, default: { ...actual, spawn } };
});

const { dropWindows, windowedTrack } = await import('./windowed-track');
const { restAfterMs } = await import('./decode-policy');

const signal = () => new AbortController().signal;
const open = async (source: string, codec: string, bitDepth: number | null) => {
  const track = await windowedTrack({ path: source, codec, bitDepth }, signal());
  if (!track) throw new Error(`expected a windowed track for ${source}`);
  return track;
};

describe('a windowed track with the real ffmpeg', () => {
  afterAll(() => {
    // a window keeps its ffmpeg after a read, and Windows does not remove a file that is open
    dropWindows();
    fs.rmSync(temp, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });

  it('goes on with the same samples when ffmpeg is started again after the rest of a reader that waited', async () => {
    // 6 s at 96 kHz and 24 bit are more than the 5 s that a window decodes ahead, so ffmpeg waits on its full pipe
    const flac = path.join(root, 'e2e', 'fixtures', 'flac-hires', '1-concert-a.flac');
    const track = await open(flac, 'FLAC', 24);
    const whole = execFileSync(ffmpegProgram(), ['-nostdin', '-v', 'error', '-fflags', '+bitexact', '-i', flac, '-c:a', 'pcm_s24le', '-f', 's24le', 'pipe:1'], {
      maxBuffer: 1024 ** 3,
    });
    const reader = track.read(0, track.size - 1, signal());
    // the header comes before ffmpeg is started, so the first samples are taken too
    const first: Buffer[] = [];
    while (first.reduce((sum, chunk) => sum + chunk.length, 0) < 64 * 1024) first.push((await reader.next()).value as Buffer);
    await new Promise((resolve) => setTimeout(resolve, restAfterMs + 1500));
    const decodesAtRest = decodes.length;
    const rest = [...first];
    for await (const chunk of reader) rest.push(chunk);

    // one ffmpeg ran up to the rest, and the rest of the track needed another one
    expect(decodesAtRest).toBe(1);
    expect(decodes.length).toBeGreaterThan(decodesAtRest);
    expect(Buffer.concat(rest).subarray(44).equals(whole)).toBe(true);
  }, 120_000);

  describe('a file of more than 4 GiB', () => {
    const file = path.join(temp, 'huge.wav');
    const sampleRate = 48000;
    const frameBytes = 4;
    const frames = 1_150_000_000;
    const markerFrame = 1_100_000_000;
    const le = (value: number, width: number) => Buffer.from(Array.from({ length: width }, (_, index) => Math.floor(value / 256 ** index) % 256));

    beforeAll(() => {
      // RF64 with the sizes in `ds64`: 16 bit stereo, silence, and one second of 440 Hz after 4 GiB
      const fmt = Buffer.concat([le(1, 2), le(2, 2), le(sampleRate, 4), le(sampleRate * frameBytes, 4), le(frameBytes, 2), le(16, 2)]);
      const dataBytes = frames * frameBytes;
      const header = Buffer.concat([
        Buffer.from('RF64'),
        le(0xffffffff, 4),
        Buffer.from('WAVE'),
        Buffer.from('ds64'),
        le(28, 4),
        le(dataBytes + 80, 8),
        le(dataBytes, 8),
        le(frames, 8),
        le(0, 4),
        Buffer.from('fmt '),
        le(fmt.length, 4),
        fmt,
        Buffer.from('data'),
        le(0xffffffff, 4),
      ]);
      const tone = Buffer.alloc(sampleRate * frameBytes);
      Array.from({ length: sampleRate }).forEach((_, frame) => {
        const sample = Math.round(Math.sin((2 * Math.PI * 440 * frame) / sampleRate) * 16000);
        tone.writeInt16LE(sample, frame * frameBytes);
        tone.writeInt16LE(sample, frame * frameBytes + 2);
      });
      fs.writeFileSync(file, header);
      fs.truncateSync(file, header.length + dataBytes);
      const handle = fs.openSync(file, 'r+');
      fs.writeSync(handle, tone, 0, tone.length, header.length + markerFrame * frameBytes);
      fs.closeSync(handle);
    }, 120_000);

    it('serves its size from the header and the samples of a seek past 4 GiB', async () => {
      const track = await open(file, 'WAV', 16);
      // the decode is 24 bit, 3 bytes a sample, behind the 80 bytes of an RF64 header
      const headerSize = track.size - frames * 6;
      expect(headerSize).toBe(80);
      expect(track.size).toBeGreaterThan(2 ** 32);

      const from = headerSize + markerFrame * 6;
      const chunks: Buffer[] = [];
      for await (const chunk of track.read(from, from + sampleRate * 6 - 1, signal())) chunks.push(chunk);
      const bytes = Buffer.concat(chunks);

      expect(bytes).toHaveLength(sampleRate * 6);
      const left = Float64Array.from({ length: sampleRate }, (_, frame) => bytes.readIntLE(frame * 6, 3) / 2 ** 23);
      expect(toneShare(left, 440, sampleRate)).toBeGreaterThan(0.9);
    }, 120_000);
  });
});
