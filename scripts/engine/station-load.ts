/** Plays a lumpy station on a null sink and counts the silences, idle, under CPU load and with a busy main process: `npx tsx scripts/engine/station-load.ts`. See docs/app/native-engine-load.md */
import { execFileSync, spawn } from 'child_process';
import { Readable } from 'stream';
import { resolve } from 'path';
import { cpus } from 'os';
import { startEngine } from '../../electron/services/engine/engine';
import { atLiveEdge } from '../../electron/services/engine/live-edge';
import { serveBytes } from '../../electron/services/engine/serve-bytes';

const rate = 44100;
const seconds = 60;
/** A station that sends this much at once, as 101 Smooth Jazz does */
const lump = 2;
const manifest = resolve(__dirname, '../../native/engine/Cargo.toml');
const target = resolve(manifest, '../target/device');
const wait = (milliseconds: number) => new Promise((done) => setTimeout(done, milliseconds));

/** The header of a 32 bit float stereo WAV of no set length, as a decoded MP3 station is */
const header = () => {
  const bytes = Buffer.alloc(44);
  bytes.write('RIFF', 0, 'latin1');
  bytes.writeUInt32LE(0xffffffff, 4);
  bytes.write('WAVEfmt ', 8, 'latin1');
  bytes.writeUInt32LE(16, 16);
  bytes.writeUInt16LE(3, 20);
  bytes.writeUInt16LE(2, 22);
  bytes.writeUInt32LE(rate, 24);
  bytes.writeUInt32LE(rate * 8, 28);
  bytes.writeUInt16LE(8, 32);
  bytes.writeUInt16LE(32, 34);
  bytes.write('data', 36, 'latin1');
  bytes.writeUInt32LE(0xffffffff, 40);
  return bytes;
};

/** A tone that is never zero for longer than a sample, so a run of zeros is a gap */
const tone = (from: number, length: number) => {
  const bytes = Buffer.alloc(length * 8);
  Array.from({ length }, (_, frame) => 0.3 * Math.sin((2 * Math.PI * 440 * (from + frame)) / rate + 0.1)).forEach((sample, frame) => {
    bytes.writeFloatLE(sample, frame * 8);
    bytes.writeFloatLE(sample, frame * 8 + 4);
  });
  return bytes;
};

const liveStation = () => {
  const stream = new Readable({ read: () => undefined });
  const started = Date.now();
  let sent = 0;
  stream.push(header());
  const timer = setInterval(() => {
    const due = Math.floor((Date.now() - started) / 1000 / lump) * lump * rate;
    if (due <= sent) return;
    stream.push(tone(sent, due - sent));
    sent = due;
  }, 20);
  stream.on('close', () => clearInterval(timer));
  return stream;
};

const openNullSink = () => {
  const name = `tunelle-load-${process.pid}`;
  const module = execFileSync('pactl', ['load-module', 'module-null-sink', `sink_name=${name}`], { encoding: 'utf8' }).trim();
  const recorder = spawn('parec', ['-d', `${name}.monitor`, '--raw', `--rate=${rate}`, '--channels=1', '--format=float32le']);
  const chunks: Buffer[] = [];
  recorder.stdout.on('data', (chunk: Buffer) => chunks.push(chunk));
  return {
    name,
    /** The length in ms of each silence of over 1 ms between the first and the last sound */
    gaps: () => {
      const bytes = Buffer.concat(chunks);
      const heard = Array.from({ length: Math.floor(bytes.length / 4) }, (_, at) => at).filter((at) => bytes.readFloatLE(at * 4) !== 0);
      // the zeros between one sample that is heard and the next
      return heard
        .slice(1)
        .map((at, index) => at - (heard[index] ?? at) - 1)
        .filter((zeros) => zeros > rate / 1000)
        .map((zeros) => Math.round((zeros / rate) * 1000));
    },
    close: () => {
      recorder.kill();
      execFileSync('pactl', ['unload-module', module]);
    },
  };
};

/** Twice as many busy processes as there are processors, which end by themselves */
const loadProcessors = () => {
  const busy = cpus().flatMap(() => [0, 1].map(() => spawn('timeout', [`${seconds + 10}`, 'sh', '-c', 'while :; do :; done'])));
  return () => busy.forEach((child) => child.kill());
};

/** Keeps the process of the harness, which stands for the main process, from doing anything else */
const stallEvery = (stall: number) => {
  const timer = setInterval(() => {
    const until = Date.now() + stall;
    while (Date.now() < until);
  }, 8000);
  return () => clearInterval(timer);
};

const scenarios: Record<string, () => () => void> = {
  idle: () => () => undefined,
  load: loadProcessors,
  'stall-1s': () => stallEvery(1000),
  'stall-2s': () => stallEvery(2000),
  'stall-3s': () => stallEvery(3000),
  'stall-4s': () => stallEvery(4000),
};

const measure = async (scenario: string) => {
  const sink = openNullSink();
  process.env.TUNELLE_ENGINE = resolve(target, 'release/tunelle-engine');
  process.env.PULSE_SINK = sink.name;
  process.env.PIPEWIRE_NODE = sink.name;
  const engine = startEngine();
  const control = new AbortController();
  engine.onEvent((event) => {
    if (event.event === 'loaded') engine.send({ cmd: 'play' });
  });
  const chunks = atLiveEdge(liveStation(), scenario);
  serveBytes(engine, 'station', { read: () => chunks }, control.signal);
  // the first run dry, which makes the reserve longer, is not counted
  await wait(20000);
  const before = sink.gaps().length;
  const stop = scenarios[scenario]?.();
  await wait(seconds * 1000);
  stop?.();
  const gaps = sink.gaps().slice(before);
  control.abort();
  engine.close();
  await engine.exited;
  sink.close();
  return { scenario, gaps: gaps.length, silentMs: gaps.reduce((sum, gap) => sum + gap, 0), longestMs: Math.max(0, ...gaps) };
};

execFileSync('cargo', ['build', '--release', '--features', 'device', '--target-dir', target, '--manifest-path', manifest], { stdio: 'inherit' });
const asked = process.argv.slice(2);
(async () => {
  // one after the other, as the load of one must not reach the next
  for (const scenario of asked.length ? asked : Object.keys(scenarios)) console.log(await measure(scenario));
  // the pipes of the engine and of the recorder would keep the process
  process.exit(0);
})();
