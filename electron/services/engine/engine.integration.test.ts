// Needs the real engine binary: the bytes it writes for a WAV, and that seek, pause and the end of the file work through its pipes
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import type { EngineEvent } from '@shared/schemas/engine';
import { startEngine } from './engine';

const root = path.resolve(__dirname, '../../..');
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'tunelle-engine-'));
const binary = path.join(root, 'native', 'engine', 'target', 'debug', process.platform === 'win32' ? 'tunelle-engine.exe' : 'tunelle-engine');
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

const play = async (name: string, commands: Parameters<ReturnType<typeof startEngine>['send']>[0][]) => {
  const out = path.join(temp, `${name}.pcm`);
  // Vitest ends a stubbed variable after each test
  vi.stubEnv('TUNELLE_ENGINE', binary);
  vi.stubEnv('TUNELLE_ENGINE_OUTPUT', `file:${out}`);
  const engine = startEngine();
  const events: EngineEvent[] = [];
  engine.onEvent((event) => events.push(event));
  await vi.waitFor(() => expect(events).toContainEqual({ event: 'ready' }), { timeout: 15000 });
  commands.forEach((command) => engine.send(command));
  await vi.waitFor(() => expect(events.some((event) => event.event === 'ended' || event.event === 'error')).toBe(true), { timeout: 15000 });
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

  it('says it when a file can not be loaded', async () => {
    const { events, samples } = await play('missing', [{ cmd: 'load', path: path.join(temp, 'missing.wav') }]);
    expect(events.at(-1)).toMatchObject({ event: 'error' });
    expect(samples).toHaveLength(0);
  });
});
