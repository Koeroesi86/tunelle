// Needs the real engine binary and a sound server: when a bass hit comes out of a device and when its bars rise, which only a stream of a device with its queue shows
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { execFileSync, spawn, spawnSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { startEngine } from './engine';

const root = path.resolve(__dirname, '../../..');
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'tunelle-sync-'));
const target = path.join(root, 'native', 'engine', 'target', 'device');
const sink = `tunelle-sync-${process.pid}`;
const rate = 48000;
const hits = 8;
const hitEvery = 2;

vi.mock('electron', () => ({ app: { isPackaged: false, getAppPath: () => '', getPath: () => '' } }));

const soundServer = process.platform === 'linux' && spawnSync('pactl', ['info']).status === 0;

/** Stereo 16 bit silence with a 200 ms hit of 94 Hz every two seconds, the first after one */
const writeHits = (file: string) => {
  const frames = rate * hits * hitEvery;
  const data = Buffer.alloc(frames * 4);
  Array.from({ length: frames }).forEach((_, frame) => {
    const into = (frame - rate) % (rate * hitEvery);
    const value = into >= 0 && into < rate / 5 ? Math.round(6000 * Math.sin((2 * Math.PI * 93.75 * into) / rate)) : 0;
    data.writeInt16LE(value, frame * 4);
    data.writeInt16LE(value, frame * 4 + 2);
  });
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + data.length, 4);
  header.write('WAVEfmt ', 8);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(2, 22);
  header.writeUInt32LE(rate, 24);
  header.writeUInt32LE(rate * 4, 28);
  header.writeUInt16LE(4, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36);
  header.writeUInt32LE(data.length, 40);
  fs.writeFileSync(file, Buffer.concat([header, data]));
};

/** The times at which something starts, after at least a second of nothing */
const onsets = (times: number[]) => times.filter((time, index) => index === 0 || time - times[index - 1] > 1000);

describe.skipIf(!soundServer)('the bars of the engine on a device', () => {
  const wav = path.join(temp, 'hits.wav');
  let module = '';

  beforeAll(() => {
    execFileSync('cargo', ['build', '--features', 'device', '--target-dir', target, '--manifest-path', path.join(root, 'native', 'engine', 'Cargo.toml')], {
      stdio: 'inherit',
    });
    writeHits(wav);
    module = execFileSync('pactl', ['load-module', 'module-null-sink', `sink_name=${sink}`], { encoding: 'utf8' }).trim();
  }, 600000);

  afterAll(() => {
    if (module) execFileSync('pactl', ['unload-module', module]);
    fs.rmSync(temp, { recursive: true, force: true });
  });

  it('rise when the hit is heard', async () => {
    vi.stubEnv('TUNELLE_ENGINE', path.join(target, 'debug', 'tunelle-engine'));
    // the default device of ALSA goes through the sound server, which these point at the null sink
    vi.stubEnv('PULSE_SINK', sink);
    vi.stubEnv('PIPEWIRE_NODE', sink);
    const heard: number[] = [];
    const shown: number[] = [];
    const recorder = spawn('parec', ['-d', `${sink}.monitor`, '--raw', `--rate=${rate}`, '--channels=1', '--format=float32le', '--latency-msec=5']);
    recorder.stdout.on('data', (chunk: Buffer) => {
      const now = performance.now();
      const samples = Math.floor(chunk.length / 4);
      Array.from({ length: samples }, (_, index) => index)
        .filter((index) => Math.abs(chunk.readFloatLE(index * 4)) > 0.02)
        .forEach((index) => heard.push(now - ((samples - index) / rate) * 1000));
    });
    const engine = startEngine();
    let ready = false;
    engine.onEvent((event) => {
      ready ||= event.event === 'ready';
      if (event.event === 'spectrum' && event.bins[4] > 100) shown.push(performance.now());
    });
    await vi.waitFor(() => expect(ready).toBe(true), { timeout: 15000 });
    engine.send({ cmd: 'load', path: wav });
    engine.send({ cmd: 'play' });
    // as often as the page asks
    const reads = setInterval(() => engine.send({ cmd: 'spectrum' }), 33);
    await new Promise((resolve) => setTimeout(resolve, hits * hitEvery * 1000 + 500));
    clearInterval(reads);
    engine.close();
    await engine.exited;
    recorder.kill();

    const sounds = onsets(heard);
    const bars = onsets(shown);
    expect(sounds).toHaveLength(hits);
    expect(bars).toHaveLength(hits);
    const lags = bars.map((time, index) => Math.round(time - sounds[index]));
    console.info(`bars after the sound, ms: ${lags.join(', ')}`);
    // the window of 2048 samples is 43 ms and a read comes every 33 ms
    expect(lags.filter((lag) => lag < -40 || lag > 80)).toEqual([]);
  }, 60000);
});
