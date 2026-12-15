// Needs the real ffmpeg and the real engine binary: the samples that the engine writes for what the decoder gives of each lossless format, whole and windowed
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import type { WebContents } from 'electron';
import type { DatabaseSync as Database } from 'node:sqlite';
import { z } from 'zod';
import { noiseFixtures, noisePcm, type NoiseFixture } from '../../../scripts/tooling/noise-fixtures';
import executeQuery from '../../database/execute-query';
import scanFolder from '../../library/scan/scan-folder';
import { createTestDatabase } from '../../test-database';
import { playThroughEngine } from '../../test-engine';
import { serveBytes } from './serve-bytes';

const root = path.resolve(__dirname, '../../..');
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'tunelle-decoder-engine-'));

// as in bit-exact.integration.test.ts: only the electron module is replaced
vi.mock('electron', async () => {
  const { EventEmitter } = await import('events');
  const { answer } = await import('../../library/reading/track-reader-worker');
  class InProcessReader extends EventEmitter {
    postMessage = async (request: Parameters<typeof answer>[0]) => this.emit('message', await answer(request));
    kill = () => this.emit('exit', 0);
  }
  return { app: { isPackaged: false, getAppPath: () => path.join(root, 'out'), getPath: () => temp }, utilityProcess: { fork: () => new InProcessReader() } };
});

const { playableFile } = await import('../../protocols/decoded-track');
const { windowedTrack } = await import('../../protocols/windowed-track');

const trackSchema = z.object({ path: z.string(), codec: z.string(), bitDepth: z.number().nullable(), sampleRate: z.number() });
type Track = z.infer<typeof trackSchema>;
const signal = () => new AbortController().signal;

/** More than two channels, and the containers whose length ffprobe does not give exactly (docs/app/decoder-windowed.md) */
const decodedWholeOnly = (file: string) => /-6ch-|^caf-alac-|^mka-/.test(file);

/** The frames of the fixture as the engine writes them: a sample is its value over 2^23, as the decoder gives 16 bit ones in 24 */
const framesOf = (fixture: NoiseFixture) => {
  const pcm = noisePcm(fixture);
  const width = fixture.bits / 8;
  return Array.from({ length: pcm.length / (width * fixture.channels) }, (_, frame) =>
    Array.from({ length: fixture.channels }, (_, channel) => pcm.readIntLE((frame * fixture.channels + channel) * width, width) / 2 ** (fixture.bits - 1))
  );
};

/** What the engine makes of the channels: stereo as it is, 5.1 as Web Audio does without the low frequency channel, cut at full scale */
const stereoOf = (frame: number[]) => {
  const [left, right, centre, , backLeft, backRight] = frame;
  const side = Math.SQRT1_2;
  return frame.length === 6
    ? [left + side * (centre + backLeft), right + side * (centre + backRight)].map((sample) => Math.min(1, Math.max(-1, sample)))
    : frame;
};

const expectSamples = (written: Float32Array, fixture: NoiseFixture) => {
  const expected = framesOf(fixture).flatMap(stereoOf);
  expect(written).toHaveLength(expected.length);
  // every sample is compared, a sum of three floats is off by 1e-7 at most
  const worst = expected.reduce((most, value, index) => Math.max(most, Math.abs(value - written[index])), 0);
  expect(worst).toBeLessThan(1e-6);
};

describe('the engine playing what the decoder gives', () => {
  let database: Database;
  const sender = { send: vi.fn() } as unknown as WebContents;

  const trackOf = async (fixture: NoiseFixture) => {
    const [track] = await executeQuery(
      database,
      { query: 'SELECT path, codec, bitDepth, sampleRate FROM library WHERE path LIKE ?', variables: [`%/fixtures/noise/${fixture.file}`] },
      trackSchema
    );
    return track;
  };

  const playWhole = async (track: Track) => {
    const file = await playableFile(track, signal());
    return playThroughEngine(path.join(temp, `whole-${path.basename(track.path)}.pcm`), [{ cmd: 'load', path: file ?? 'missing' }, { cmd: 'play' }]);
  };

  const playWindowed = async (track: Track) => {
    const windowed = await windowedTrack(track, signal());
    return windowed
      ? playThroughEngine(path.join(temp, `windowed-${path.basename(track.path)}.pcm`), [{ cmd: 'play' }], (engine) =>
          serveBytes(engine, `${path.basename(track.path)}.wav`, windowed, signal())
        )
      : undefined;
  };

  beforeAll(async () => {
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    execFileSync('cargo', ['build', '--manifest-path', path.join(root, 'native', 'engine', 'Cargo.toml')], { stdio: 'inherit' });
    database = await createTestDatabase();
    global._database = database;
    global._appDataPath = temp;
    await scanFolder(path.join(root, 'e2e', 'fixtures', 'noise'), sender);
  }, 300000);

  afterAll(() => {
    global._database = undefined;
    fs.rmSync(temp, { recursive: true, force: true });
  });

  it.each(noiseFixtures)(
    'writes every sample of $file to the end, from the whole decode and from the windowed one',
    async (fixture) => {
      const track = await trackOf(fixture);
      const whole = await playWhole(track);
      const windowed = await playWindowed(track);

      expect(windowed === undefined).toBe(decodedWholeOnly(fixture.file));
      expect(whole.events).toContainEqual(expect.objectContaining({ event: 'loaded', sampleRate: fixture.sampleRate, channels: fixture.channels }));
      expect(whole.events.at(-1)).toEqual({ event: 'ended' });
      [whole, windowed].forEach((played) => played && expectSamples(played.samples, fixture));
      if (windowed) expect(windowed.events.at(-1)).toEqual({ event: 'ended' });
    },
    60000
  );
});
