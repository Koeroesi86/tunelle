// Needs the real engine binary: the bytes it writes for a WAV, a file or one that is sent through its pipes, and that seek, pause and the end work, also for the unsized WAV that ffmpeg writes for a station
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { execFileSync } from 'child_process';
import fs from 'fs';
import http from 'http';
import os from 'os';
import path from 'path';
import type { EngineEvent } from '@shared/schemas/engine';
import { startEngine } from './engine';
import { loadStation } from './load-station';
import { serveBytes } from './serve-bytes';

const root = path.resolve(__dirname, '../../..');
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'tunelle-engine-'));
const binary = path.join(root, 'native', 'engine', 'target', 'debug', process.platform === 'win32' ? 'tunelle-engine.exe' : 'tunelle-engine');
// the station is decoded by the ffmpeg of the build, found through Electron's app
vi.mock('electron', () => ({ app: { isPackaged: false, getAppPath: () => path.join(__dirname, '../../..', 'out'), getPath: () => '' } }));
const rate = 8000;
const frames = 4000;

/** Stereo 24 bit with a value of its own in each sample, so a swapped channel or a lost frame shows */
const sampleAt = (frame: number, channel: number) => (frame * 2 + channel + 1) * 100 * (channel ? -1 : 1);

const writeWav = (file: string) => {
  const data = Buffer.alloc(frames * 6);
  Array.from({ length: frames * 2 }).forEach((_, index) => data.writeIntLE(sampleAt(Math.floor(index / 2), index % 2), index * 3, 3));
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + data.length, 4);
  header.write('WAVEfmt ', 8);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(2, 22);
  header.writeUInt32LE(rate, 24);
  header.writeUInt32LE(rate * 6, 28);
  header.writeUInt16LE(6, 32);
  header.writeUInt16LE(24, 34);
  header.write('data', 36);
  header.writeUInt32LE(data.length, 40);
  fs.writeFileSync(file, Buffer.concat([header, data]));
};

const expected = (from: number) =>
  Float32Array.from({ length: (frames - from) * 2 }, (_, index) => sampleAt(from + Math.floor(index / 2), index % 2) / 2 ** 23);

type Engine = ReturnType<typeof startEngine>;

/** Runs the engine until its last track ended or failed; `tracks` is how many are played one after the other */
const play = async (name: string, commands: Parameters<Engine['send']>[0][], load?: (engine: Engine) => unknown, tracks = 1) => {
  const out = path.join(temp, `${name}.pcm`);
  // Vitest ends a stubbed variable after each test
  vi.stubEnv('TUNELLE_ENGINE', binary);
  vi.stubEnv('TUNELLE_ENGINE_OUTPUT', `file:${out}`);
  const engine = startEngine();
  const events: EngineEvent[] = [];
  engine.onEvent((event) => events.push(event));
  await vi.waitFor(() => expect(events).toContainEqual({ event: 'ready' }), { timeout: 15000 });
  await load?.(engine);
  commands.forEach((command) => engine.send(command));
  const finished = () => events.filter((event) => ['advanced', 'ended', 'error', 'playbackFailed'].includes(event.event)).length;
  await vi.waitFor(() => expect(finished()).toBe(tracks), { timeout: 15000 });
  engine.close();
  await engine.exited;
  const bytes = fs.readFileSync(out);
  return { events, samples: new Float32Array(bytes.buffer, bytes.byteOffset, bytes.length / 4) };
};

describe('the engine', () => {
  const wav = path.join(temp, 'ramp.wav');

  beforeAll(() => {
    execFileSync('cargo', ['build', '--manifest-path', path.join(root, 'native', 'engine', 'Cargo.toml')], { stdio: 'inherit' });
    writeWav(wav);
  }, 300000);

  afterAll(() => fs.rmSync(temp, { recursive: true, force: true }));

  it('writes every sample of a 24 bit file as sample / 2^23, in order', async () => {
    const { events, samples } = await play('whole', [{ cmd: 'load', path: wav }, { cmd: 'play' }]);
    expect(events).toContainEqual({ event: 'loaded', path: wav, duration: frames / rate, sampleRate: rate, channels: 2, bitsPerSample: 24, float: false });
    expect(Array.from(samples)).toEqual(Array.from(expected(0)));
    expect(events.at(-1)).toEqual({ event: 'ended' });
  });

  it('starts from the position of a seek', async () => {
    const { samples } = await play('seek', [{ cmd: 'load', path: wav }, { cmd: 'seek', seconds: 0.25 }, { cmd: 'play' }]);
    expect(Array.from(samples)).toEqual(Array.from(expected(0.25 * rate)));
  });

  it('scales by the volume', async () => {
    const { samples } = await play('volume', [{ cmd: 'load', path: wav }, { cmd: 'volume', value: 0.5 }, { cmd: 'play' }]);
    expect(Array.from(samples)).toEqual(Array.from(expected(0), (value) => value * 0.5));
  });

  it('applies the normalization gain and the equalizer that are sent', async () => {
    const bands = [{ type: 'lowshelf' as const, frequency: 100, gain: 0 }];
    const { samples } = await play('effects', [{ cmd: 'gain', value: 0.25 }, { cmd: 'equalizer', bands }, { cmd: 'load', path: wav }, { cmd: 'play' }]);
    expect(Array.from(samples)).toEqual(Array.from(expected(0), (value) => value * 0.25));
  });

  it('asks for the bytes of a track that is not a file, also after a seek, and writes the same samples', async () => {
    const bytes = fs.readFileSync(wav);
    // chunks that do not end on a frame
    const read = async function* (start: number, end: number) {
      for (let at = start; at <= end; at += 1001) yield bytes.subarray(at, Math.min(at + 1001, end + 1));
    };
    const source = { size: bytes.length, read };
    const signal = new AbortController().signal;
    const { samples, events } = await play('sent', [{ cmd: 'seek', seconds: 0.25 }, { cmd: 'play' }], (engine) =>
      serveBytes(engine, 'sent.wav', source, signal)
    );
    expect(events).toContainEqual(expect.objectContaining({ event: 'loaded', path: 'sent.wav', duration: frames / rate }));
    expect(Array.from(samples)).toEqual(Array.from(expected(0.25 * rate)));
  });

  it('writes every sample of a station, whose length no header says', async () => {
    const server = http.createServer((_request, response) => response.end(fs.readFileSync(wav)));
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    const uuid = '96062a9b-0601-11e8-ae97-52543be04c81';
    const deps = {
      resolveStream: async () => `http://127.0.0.1:${typeof address === 'object' ? address?.port : ''}/`,
      onTitle: vi.fn(),
      onSampleRate: vi.fn(),
      onFailure: vi.fn(),
    };
    const { signal } = new AbortController();

    const { samples, events } = await play('station', [{ cmd: 'play' }], (engine) => loadStation(engine, uuid, signal, deps));
    server.close();
    expect(deps.onFailure).not.toHaveBeenCalled();

    expect(events).toContainEqual(expect.objectContaining({ event: 'loaded', path: uuid, sampleRate: rate, channels: 2 }));
    expect(events.find((event) => event.event === 'loaded')).not.toHaveProperty('duration');
    expect(Array.from(samples)).toEqual(Array.from(expected(0)));
    expect(events.at(-1)).toEqual({ event: 'ended' });
  });

  it('goes on with the queued track without a gap', async () => {
    const { events, samples } = await play(
      'queued',
      [{ cmd: 'load', path: wav }, { cmd: 'load', path: wav, next: { gain: 0.5 } }, { cmd: 'play' }],
      undefined,
      2
    );
    expect(events).toContainEqual({ event: 'advanced', path: wav });
    expect(Array.from(samples)).toEqual([...expected(0), ...Array.from(expected(0), (value) => value * 0.5)]);
  });

  it('has no devices to list or choose when the output is a file', async () => {
    const { events } = await play('devices', [{ cmd: 'devices' }, { cmd: 'device' }, { cmd: 'device', id: 'hw:1' }]);
    expect(events).toContainEqual({ event: 'devices', devices: [] });
    // the default device is taken without a word, so the only failure is that of the named one
    expect(events.filter(({ event }) => event === 'playbackFailed')).toEqual([
      { event: 'playbackFailed', message: 'cannot change the device: this output has no devices' },
    ]);
  });

  it('tells no position without a track, which would replace the one that the page keeps', async () => {
    const { events } = await play('nothing', [{ cmd: 'pause' }, { cmd: 'seek', seconds: 12 }, { cmd: 'load', path: path.join(temp, 'missing.wav') }]);
    expect(events.map(({ event }) => event)).toEqual(['ready', 'error']);
  });

  it('says it when a file can not be loaded', async () => {
    const { events, samples } = await play('missing', [{ cmd: 'load', path: path.join(temp, 'missing.wav') }]);
    expect(events.at(-1)).toMatchObject({ event: 'error' });
    expect(samples).toHaveLength(0);
  });
});
