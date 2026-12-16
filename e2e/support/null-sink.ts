import { execFileSync, spawn, spawnSync } from 'child_process';
import { resolve } from 'path';

const manifest = resolve(__dirname, '../../native/engine/Cargo.toml');
/** Beside the build without the device output, which the other specs run */
const target = resolve(manifest, '../target/device');
const rate = 44_100;
/** 5 ms: a tone crosses zero for a fraction of that */
const dropoutFrames = Math.round(rate / 200);

export const hasSoundServer = () => process.platform === 'linux' && spawnSync('pactl', ['info']).status === 0;

export const buildDeviceEngine = () =>
  execFileSync('cargo', ['build', '--features', 'device', '--target-dir', target, '--manifest-path', manifest], { stdio: 'inherit' });

/** A sound device that nobody hears, what is played on it, and the variables that make the engine play there */
export const openNullSink = () => {
  const name = `tunelle-soak-${process.pid}`;
  const module = execFileSync('pactl', ['load-module', 'module-null-sink', `sink_name=${name}`], { encoding: 'utf8' }).trim();
  const recorder = spawn('parec', ['-d', `${name}.monitor`, '--raw', `--rate=${rate}`, '--channels=2', '--format=float32le', '--latency-msec=20']);
  const empty = () => ({ frames: 0, dropouts: 0, longestMs: 0, left: 0, right: 0, apart: 0 });
  let taken = empty();
  let silent = 0;
  let rest = Buffer.alloc(0);

  recorder.stdout.on('data', (chunk: Buffer) => {
    const bytes = Buffer.concat([rest, chunk]);
    const frames = Math.floor(bytes.length / 8);
    rest = bytes.subarray(frames * 8);
    for (let frame = 0; frame < frames; frame += 1) {
      const left = bytes.readFloatLE(frame * 8);
      const right = bytes.readFloatLE(frame * 8 + 4);
      silent = Math.max(Math.abs(left), Math.abs(right)) < 0.005 ? silent + 1 : 0;
      taken.dropouts += silent === dropoutFrames ? 1 : 0;
      taken.longestMs = Math.max(taken.longestMs, Math.round((silent / rate) * 1000));
      taken.left += left ** 2;
      taken.right += right ** 2;
      taken.apart += Math.abs(left - right) > 1e-3 ? 1 : 0;
    }
    taken.frames += frames;
  });

  return {
    env: {
      TUNELLE_ENGINE: resolve(target, 'debug/tunelle-engine'),
      // the default device of ALSA goes through the sound server, which these point at the null sink
      PULSE_SINK: name,
      PIPEWIRE_NODE: name,
    },
    /** What was recorded since the last call, with the levels as RMS */
    take: () => {
      const { frames, left, right, ...counts } = taken;
      taken = empty();
      return { ...counts, frames, seconds: frames / rate, left: Math.sqrt(left / Math.max(frames, 1)), right: Math.sqrt(right / Math.max(frames, 1)) };
    },
    close: () => {
      recorder.kill();
      execFileSync('pactl', ['unload-module', module]);
    },
  };
};
