import { execFileSync } from 'child_process';
import { closeSync, fstatSync, openSync, readSync } from 'fs';
import { resolve } from 'path';
import type { ElectronApplication, Page } from '@playwright/test';
import { expect, navigate, ui } from './app';

const manifest = resolve(__dirname, '../../native/engine/Cargo.toml');
const rate = 44_100;
/** Half a second of the file output: stereo, 32 bit float */
const halfSecond = (rate / 2) * 2 * 4;

const engineBinary = resolve(manifest, '../target/debug', process.platform === 'win32' ? 'tunelle-engine.exe' : 'tunelle-engine');

export const buildEngine = () => execFileSync('cargo', ['build', '--manifest-path', manifest], { stdio: 'inherit' });

/** The variables that make the app run that engine, writing to the file in real time */
export const engineEnv = (output: string) => ({ TUNELLE_ENGINE: engineBinary, TUNELLE_ENGINE_OUTPUT: `file:${output}`, TUNELLE_ENGINE_REALTIME: '1' });

/** Turns the native engine on, or off again */
export const toggleEngine = async (page: Page) => {
  await navigate(page, 'Settings');
  await page.getByRole('switch', { name: ui('Native audio engine (experimental)') }).click();
};

export const sizeOf = (file: string) => {
  const handle = openSync(file, 'r');
  const { size } = fstatSync(handle);
  closeSync(handle);
  return size;
};

/** The pitch of the left channel in the last half second that the engine wrote, from its rising zero crossings */
export const pitchOf = (file: string) => {
  const bytes = Buffer.alloc(halfSecond);
  const handle = openSync(file, 'r');
  const { size } = fstatSync(handle);
  const read = readSync(handle, bytes, 0, halfSecond, Math.max(0, size - (size % 8) - halfSecond));
  closeSync(handle);
  if (read < halfSecond) return 0;

  const left = Array.from({ length: halfSecond / 8 }, (_, frame) => bytes.readFloatLE(frame * 8));
  return left.filter((sample, index) => sample >= 0 && left[index - 1] < 0).length * 2;
};

/** The level of each channel and the frames where they differ, over the bytes from `from` to the end of the file (stereo, 32 bit float) */
export const channelsSince = (file: string, from: number) => {
  const size = sizeOf(file);
  const length = size - from - ((size - from) % 8);
  const bytes = Buffer.alloc(length);
  const handle = openSync(file, 'r');
  readSync(handle, bytes, 0, length, from);
  closeSync(handle);

  const frames = Array.from({ length: length / 8 }, (_, frame) => ({ left: bytes.readFloatLE(frame * 8), right: bytes.readFloatLE(frame * 8 + 4) }));
  const rms = (pick: (frame: (typeof frames)[number]) => number) =>
    Math.sqrt(frames.reduce((sum, frame) => sum + pick(frame) ** 2, 0) / Math.max(frames.length, 1));
  return {
    end: from + length,
    frames: frames.length,
    left: rms(({ left }) => left),
    right: rms(({ right }) => right),
    apart: frames.filter(({ left, right }) => Math.abs(left - right) > 1e-4).length,
  };
};

/** The size of the file once nothing is written to it: the same in two reads that are apart */
export const whenStill = async (file: string) => {
  let written = -1;
  await expect
    .poll(
      () => {
        const before = written;
        written = sizeOf(file);
        return written - before;
      },
      { intervals: [500] }
    )
    .toBe(0);
  return written;
};

/** The processes of the system with their parent and working set, as `pid parent kilobytes name` lines */
const processList = () =>
  process.platform === 'win32'
    ? execFileSync(
        'powershell',
        [
          '-NoProfile',
          '-Command',
          'Get-CimInstance Win32_Process | ForEach-Object { "$($_.ProcessId) $($_.ParentProcessId) $([int]($_.WorkingSetSize / 1KB)) $($_.Name)" }',
        ],
        { encoding: 'utf8' }
      )
    : execFileSync('ps', ['-A', '-o', 'pid=,ppid=,rss=,comm='], { encoding: 'utf8' });

/** The engines that the main process runs: the app has one, and it keeps it */
export const engineProcesses = async (app: ElectronApplication) => {
  const main = await app.evaluate(() => process.pid);
  return processList()
    .split('\n')
    .map((line) => line.trim().split(/\s+/))
    .filter(([, parent, , ...name]) => Number(parent) === main && name.join(' ').includes('tunelle-engine'))
    .map(([pid, , kilobytes]) => ({ pid: Number(pid), mb: Math.round(Number(kilobytes) / 102.4) / 10 }));
};
