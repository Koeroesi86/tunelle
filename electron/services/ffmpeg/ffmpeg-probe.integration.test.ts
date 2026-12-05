// Needs the real ffmpeg: that the bundled build passes the probe, what a missing file and a program that is not ffmpeg make of it, and that the whitelists stop what a unit test can only see in the arguments
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { decoders } from '../../protocols/ffmpeg-program';
import { probeFfmpeg } from './ffmpeg-probe';
import { inputSafety } from './ffmpeg-safety';
import { sampleFlac, sampleSamples } from './ffmpeg-sample';

const root = path.resolve(__dirname, '../../..');
const bin = path.join(root, '.cache', 'ffmpeg', 'install', 'bin');
const exe = (name: string) => (process.platform === 'win32' ? `${name}.exe` : name);
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'tunelle-ffmpeg-'));
const copy = path.join(temp, 'copy');
const notFfmpeg = path.join(temp, 'not-ffmpeg');

// the electron module only says where the app is
vi.mock('electron', () => ({ app: { isPackaged: false, getAppPath: () => path.join(root, 'out') } }));

describe('the probe with the real ffmpeg', () => {
  beforeAll(() => {
    [copy, notFfmpeg].forEach((folder) => fs.mkdirSync(folder));
    ['ffmpeg', 'ffprobe'].forEach((name) => fs.copyFileSync(path.join(bin, exe(name)), path.join(copy, exe(name))));
    // a program that runs but is not ffmpeg, with an ffprobe next to it
    ['ffmpeg', 'ffprobe'].forEach((name) => fs.copyFileSync(process.execPath, path.join(notFfmpeg, exe(name))));
  });

  afterAll(() => fs.rmSync(temp, { recursive: true, force: true }));

  it('passes the bundled ffmpeg, which decodes the sample to the right samples', async () => {
    expect(await probeFfmpeg(path.join(bin, exe('ffmpeg')))).toEqual(expect.objectContaining({ usable: true, decoders: expect.arrayContaining(['flac']) }));
  });

  it('passes the bundled build at another path, as a binary of the user', async () => {
    expect((await probeFfmpeg(path.join(copy, exe('ffmpeg')))).usable).toBe(true);
  });

  it('does not use a file that is not there', async () => {
    expect(await probeFfmpeg(path.join(temp, 'missing'))).toEqual(expect.objectContaining({ usable: false, reason: 'missing' }));
  });

  it('does not use a program that is not ffmpeg', async () => {
    expect(await probeFfmpeg(path.join(notFfmpeg, exe('ffmpeg')))).toEqual(expect.objectContaining({ usable: false, reason: 'noProbe' }));
  });

  it('tries the binary of the user before the bundled one, and skips one that fails the probe', async () => {
    vi.stubEnv('FLATPAK_ID', '');
    vi.stubEnv('TUNELLE_FFMPEG', path.join(copy, exe('ffmpeg')));
    expect((await decoders()).map(({ kind }) => kind)).toEqual(['custom', 'bundled']);

    vi.stubEnv('TUNELLE_FFMPEG', path.join(notFfmpeg, exe('ffmpeg')));
    expect((await decoders()).map(({ kind }) => kind)).toEqual(['bundled']);
  });
});

describe('the whitelists with the real ffmpeg', () => {
  const decode = (safety: string[]) =>
    execFileSync(path.join(bin, exe('ffmpeg')), ['-v', 'error', ...safety, '-f', 'flac', '-i', 'pipe:0', '-f', 's16le', 'pipe:1'], {
      input: sampleFlac,
      stdio: ['pipe', 'pipe', 'pipe'],
    });

  it('decodes a format of the whitelist', () => {
    expect(decode(inputSafety()).equals(sampleSamples)).toBe(true);
  });

  it('refuses a format that is not on it', () => {
    expect(() => decode(inputSafety('wav'))).toThrow();
  });
});
