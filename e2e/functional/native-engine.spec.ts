// Needs the real app: that the page, its IPC, the main process and the engine binary play a track, a station and a server track together
import { execFileSync } from 'child_process';
import { closeSync, fstatSync, mkdtempSync, openSync, readSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join, resolve } from 'path';
import type { Page } from '@playwright/test';
import { addFolder, expect, navigate, test as base, ui } from '../support/app';
import { albums } from '../support/library';
import { player } from '../support/player';
import { startToneStations } from '../support/radio-station';
import { playSubsonicAlbum, startSubsonic } from '../support/subsonic-server';

const test = base.extend<{ stations: Awaited<ReturnType<typeof startToneStations>> }>({
  stations: async ({}, use) => {
    const stations = await startToneStations([{ frequency: 440 }, { frequency: 880 }]);
    await use(stations);
    stations.close();
  },
  // the app is pointed to these stations in place of the silent ones
  directory: async ({ stations }, use) => use(stations),
});

const manifest = resolve(__dirname, '../../native/engine/Cargo.toml');
const binary = resolve(manifest, '../target/debug', process.platform === 'win32' ? 'tunelle-engine.exe' : 'tunelle-engine');
const rate = 44_100;
/** Half a second of the file output: stereo, 32 bit float */
const halfSecond = (rate / 2) * 2 * 4;

const sizeOf = (file: string) => {
  const handle = openSync(file, 'r');
  const { size } = fstatSync(handle);
  closeSync(handle);
  return size;
};

/** The pitch of the left channel in the last half second that the engine wrote, from its rising zero crossings */
const pitchOf = (file: string) => {
  const bytes = Buffer.alloc(halfSecond);
  const handle = openSync(file, 'r');
  const { size } = fstatSync(handle);
  const read = readSync(handle, bytes, 0, halfSecond, Math.max(0, size - (size % 8) - halfSecond));
  closeSync(handle);
  if (read < halfSecond) return 0;

  const left = Array.from({ length: halfSecond / 8 }, (_, frame) => bytes.readFloatLE(frame * 8));
  return left.filter((sample, index) => sample >= 0 && left[index - 1] < 0).length * 2;
};

/** The size of the file once nothing is written to it: the same in two reads that are apart */
const whenStill = async (file: string) => {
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

test.describe('the native engine', () => {
  const folder = mkdtempSync(join(tmpdir(), 'tunelle-e2e-engine-'));

  test.beforeAll(() => {
    test.setTimeout(300_000);
    execFileSync('cargo', ['build', '--manifest-path', manifest], { stdio: 'inherit' });
  });

  test.afterAll(() => rmSync(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));

  /** The app with the engine that writes to a file of this name, and how to turn the setting on */
  const engineRun = (name: string) => {
    const output = join(folder, `${name}.pcm`);
    return { output, env: { TUNELLE_ENGINE: binary, TUNELLE_ENGINE_OUTPUT: `file:${output}`, TUNELLE_ENGINE_REALTIME: '1' } };
  };

  const useEngine = async (page: Page) => {
    await navigate(page, 'Settings');
    await page.getByRole('switch', { name: ui('Native audio engine (experimental)') }).click();
  };

  test('plays, skips, pauses and resumes what the player controls say', async ({ music, start }) => {
    const { output, env } = engineRun('library');
    const { page } = await start({ env });
    await addFolder(page, music, albums.flatMap((album) => album.tracks).length);
    await useEngine(page);
    const controls = player(page);

    await controls.playAlbum('Pitch Perfect');
    await expect.poll(() => pitchOf(output)).toBeCloseTo(440, -1);

    await controls.next();
    await expect(controls.title()).toHaveText('Octave Up');
    await expect.poll(() => pitchOf(output)).toBeCloseTo(880, -1);

    await controls.pause();
    const written = await whenStill(output);

    await controls.play();
    await expect.poll(() => sizeOf(output)).toBeGreaterThan(written);
    await expect.poll(() => pitchOf(output)).toBeCloseTo(880, -1);
  });

  test('plays a station, connects again when its stream breaks and lets go of it on pause', async ({ start, stations }) => {
    const { output, env } = engineRun('station');
    const { page } = await start({ env });
    await useEngine(page);
    const controls = player(page);

    await navigate(page, 'Radio stations');
    await page.getByText('Night Owl FM').dblclick();
    await expect.poll(() => pitchOf(output), { timeout: 30_000 }).toBeCloseTo(440, -1);

    stations.drop();
    await expect.poll(() => stations.connections(), { timeout: 30_000 }).toBe(2);
    await expect.poll(() => pitchOf(output), { timeout: 30_000 }).toBeCloseTo(880, -1);

    await controls.pause();
    const written = await whenStill(output);
    await page.getByRole('button', { name: ui('Play'), exact: true }).click();
    await expect.poll(() => stations.connections(), { timeout: 30_000 }).toBe(3);
    await expect.poll(() => sizeOf(output), { timeout: 30_000 }).toBeGreaterThan(written);
  });

  test('plays the tracks of a server, the next one after the end of the first', async ({ start }) => {
    const server = await startSubsonic();
    const { output, env } = engineRun('server');
    const { page } = await start({ env });
    await useEngine(page);
    const controls = player(page);

    await playSubsonicAlbum(page, server.url);
    await expect(controls.title()).toHaveText('Remote A');
    await expect.poll(() => pitchOf(output)).toBeCloseTo(440, -1);

    await controls.seekTo(29);
    await expect(controls.title()).toHaveText('Remote Octave');
    await expect.poll(() => pitchOf(output)).toBeCloseTo(880, -1);
    server.takeAway();
  });
});
