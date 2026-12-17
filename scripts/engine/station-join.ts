/** Queues a station behind a track as the page does and measures the join on a null sink: `npx tsx scripts/engine/station-join.ts [lead ...]`. See docs/app/native-engine-gapless.md */
import { execFileSync, spawn } from 'child_process';
import { Readable } from 'stream';
import { resolve } from 'path';
import { startEngine } from '../../electron/services/engine/engine';
import { atLiveEdge } from '../../electron/services/engine/live-edge';
import { serveBytes } from '../../electron/services/engine/serve-bytes';
import { joinOf, stationSamples, trackHz } from './station-join-analysis';
import { sine } from './signals';

const rate = 44100;
const trackSeconds = 12;
const afterJoinSeconds = 8;
const manifest = resolve(__dirname, '../../native/engine/Cargo.toml');
const target = resolve(manifest, '../target/device');
const wait = (milliseconds: number) => new Promise((done) => setTimeout(done, milliseconds));

const header = (dataSize: number, riffSize: number) => {
  const bytes = Buffer.alloc(44);
  bytes.write('RIFF', 0, 'latin1');
  bytes.writeUInt32LE(riffSize, 4);
  bytes.write('WAVEfmt ', 8, 'latin1');
  bytes.writeUInt32LE(16, 16);
  bytes.writeUInt16LE(1, 20);
  bytes.writeUInt16LE(2, 22);
  bytes.writeUInt32LE(rate, 24);
  bytes.writeUInt32LE(rate * 4, 28);
  bytes.writeUInt16LE(4, 32);
  bytes.writeUInt16LE(16, 34);
  bytes.write('data', 36, 'latin1');
  bytes.writeUInt32LE(dataSize, 40);
  return bytes;
};

const pcm = (samples: Float32Array) => {
  const bytes = Buffer.alloc(samples.length * 4);
  samples.forEach((sample, index) => {
    bytes.writeInt16LE(Math.round(sample * 32767), index * 4);
    bytes.writeInt16LE(Math.round(sample * 32767), index * 4 + 2);
  });
  return bytes;
};

const trackWav = Buffer.concat([header(trackSeconds * rate * 4, trackSeconds * rate * 4 + 36), pcm(sine(trackHz, rate, trackSeconds, 0.5))]);

/** A live WAV of no size that is made as time passes, in blocks of 100 ms */
const liveStation = () => {
  const stream = new Readable({ read: () => undefined });
  const started = Date.now();
  let sent = 0;
  stream.push(header(0xffffffff, 0xffffffff));
  const timer = setInterval(() => {
    const due = Math.floor(((Date.now() - started) / 1000) * 10) / 10;
    if (due <= sent) return;
    stream.push(pcm(stationSamples(rate, sent, due - sent)));
    sent = due;
  }, 20);
  stream.on('close', () => clearInterval(timer));
  return stream;
};

const openNullSink = () => {
  const name = `tunelle-join-${process.pid}`;
  const module = execFileSync('pactl', ['load-module', 'module-null-sink', `sink_name=${name}`], { encoding: 'utf8' }).trim();
  const recorder = spawn('parec', ['-d', `${name}.monitor`, '--raw', `--rate=${rate}`, '--channels=2', '--format=float32le', '--latency-msec=10']);
  const chunks: Buffer[] = [];
  // what parec sends is recorded 10 ms before it arrives, so the first block says when sample 0 was heard
  let startedAt: number | undefined;
  recorder.stdout.on('data', (chunk: Buffer) => {
    startedAt ??= Date.now() - 10;
    chunks.push(chunk);
  });
  return {
    name,
    /** When the first sample of the recording was heard, in ms of the clock */
    startedAt: () => startedAt,
    /** The left channel of everything recorded */
    samples: () => {
      const bytes = Buffer.concat(chunks);
      return Float32Array.from({ length: Math.floor(bytes.length / 8) }, (_, frame) => bytes.readFloatLE(frame * 8));
    },
    close: () => {
      recorder.kill();
      execFileSync('pactl', ['unload-module', module]);
    },
  };
};

const measure = async (lead: number) => {
  const sink = openNullSink();
  process.env.TUNELLE_ENGINE = resolve(target, 'debug/tunelle-engine');
  process.env.PULSE_SINK = sink.name;
  process.env.PIPEWIRE_NODE = sink.name;
  const engine = startEngine();
  const control = new AbortController();
  let connectedAt: number | undefined;
  let connectedAtMs = 0;
  let joined = false;

  engine.onEvent((event) => {
    if (event.event === 'loaded' && event.path === 'track') engine.send({ cmd: 'play' });
    if (event.event === 'advanced') joined = true;
    // the page queues the station on a position that is within `lead` of the end
    if (event.event !== 'position' || connectedAt !== undefined || event.seconds < trackSeconds - lead) return;

    connectedAt = event.seconds;
    connectedAtMs = Date.now();
    const chunks = atLiveEdge(liveStation(), `join-${lead}`);
    serveBytes(engine, 'station', { read: () => chunks }, control.signal, { gain: 1 });
  });

  serveBytes(
    engine,
    'track',
    {
      size: trackWav.length,
      read: async function* (from) {
        yield trackWav.subarray(from);
      },
    },
    control.signal
  );
  while (!joined) await wait(100);
  await wait(afterJoinSeconds * 1000);
  engine.close();
  await engine.exited;
  const samples = sink.samples();
  sink.close();
  control.abort();

  const join = joinOf(samples, rate);
  if (!join || connectedAt === undefined) return { lead, failed: 'the station was not heard' };
  const heardAt = ((sink.startedAt() ?? 0) - connectedAtMs) / 1000 + join.markAt;
  return { lead, gap: join.gap, behind: Math.round((heardAt - join.second) * 10) / 10, connectedAt };
};

execFileSync('cargo', ['build', '--features', 'device', '--target-dir', target, '--manifest-path', manifest], { stdio: 'inherit' });
const leads = process.argv.slice(2).map(Number);
(async () => {
  // one after the other: they share the sound server and the engine binary
  const results = await (leads.length ? leads : [6, 5, 4, 3, 2]).reduce<Promise<unknown[]>>(
    async (done, lead) => [...(await done), await measure(lead)],
    Promise.resolve([])
  );
  console.table(results);
  process.exit(0);
})().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
