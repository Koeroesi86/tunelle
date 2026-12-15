// Needs the real app: that the page, its IPC, the main process and the engine binary play a track, a station and a server track together
import { mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { addFolder, expect, navigate, test as base, ui } from '../support/app';
import { buildEngine, engineEnv, pitchOf, sizeOf, toggleEngine, whenStill } from '../support/engine';
import { like, playOnlineLiked } from '../support/favourites';
import { albums } from '../support/library';
import { player } from '../support/player';
import { startToneStations } from '../support/radio-station';
import { addSubsonic, playSubsonicAlbum, startSubsonic } from '../support/subsonic-server';

const test = base.extend<{ stations: Awaited<ReturnType<typeof startToneStations>> }>({
  stations: async ({}, use) => {
    const stations = await startToneStations([{ frequency: 440 }, { frequency: 880 }]);
    await use(stations);
    stations.close();
  },
  // the app is pointed to these stations in place of the silent ones
  directory: async ({ stations }, use) => use(stations),
});

test.describe('the native engine', () => {
  const folder = mkdtempSync(join(tmpdir(), 'tunelle-e2e-engine-'));

  test.beforeAll(() => {
    test.setTimeout(300_000);
    buildEngine();
  });

  test.afterAll(() => rmSync(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));

  /** The app with the engine that writes to a file of this name, and how to turn the setting on */
  const engineRun = (name: string) => {
    const output = join(folder, `${name}.pcm`);
    return { output, env: engineEnv(output) };
  };

  test('plays, skips, pauses and resumes what the player controls say', async ({ music, start }) => {
    const { output, env } = engineRun('library');
    const { page } = await start({ env });
    await addFolder(page, music, albums.flatMap((album) => album.tracks).length);
    await toggleEngine(page);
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

  test('gives the position, the end of a track and the paused state to the same helpers as the audio elements', async ({ music, start }) => {
    const { output, env } = engineRun('helpers');
    const { page } = await start({ env });
    await addFolder(page, music, albums.flatMap((album) => album.tracks).length);
    await toggleEngine(page);
    const controls = player(page);

    await controls.playAlbum('Pitch Perfect');
    await controls.expectPlaying();
    await expect.poll(() => controls.currentTime()).toBeGreaterThan(0.5);

    await controls.skipToEnd(1.5);
    await expect(controls.title()).toHaveText('Octave Up', { timeout: 30_000 });
    await expect.poll(() => pitchOf(output), { timeout: 30_000 }).toBeCloseTo(880, -1);

    await controls.pause();
    await controls.expectPaused();
  });

  test('plays a station, connects again when its stream breaks and lets go of it on pause', async ({ start, stations }) => {
    const { output, env } = engineRun('station');
    const { page } = await start({ env });
    await toggleEngine(page);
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
    await toggleEngine(page);
    const controls = player(page);

    await playSubsonicAlbum(page, server.url);
    await expect(controls.title()).toHaveText('Remote A');
    await expect.poll(() => pitchOf(output)).toBeCloseTo(440, -1);

    await controls.seekTo(29);
    await expect(controls.title()).toHaveText('Remote Octave');
    await expect.poll(() => pitchOf(output)).toBeCloseTo(880, -1);
    server.takeAway();
  });

  test('queues a station behind a track in its last seconds and joins it, connecting once', async ({ start, stations }) => {
    const server = await startSubsonic();
    const { output, env } = engineRun('join');
    const { page } = await start({ env });
    await toggleEngine(page);
    const controls = player(page);

    await addSubsonic(page, server.url);
    await like(page, 'Far Away');
    await navigate(page, 'Radio stations');
    await like(page, 'Night Owl FM');
    await playOnlineLiked(page);
    await expect(controls.title()).toHaveText('Remote A');

    await controls.seekTo(29);
    await expect(controls.title()).toHaveText('Remote Octave');
    await expect.poll(() => pitchOf(output)).toBeCloseTo(880, -1);
    // far from its end the station is not connected, as one queued early would play from far behind the live edge
    expect(stations.connections(), 'connections to the station while the track plays').toBe(0);

    await controls.skipToEnd(8);
    await expect.poll(() => stations.connections(), { timeout: 30_000 }).toBe(1);
    await expect.poll(() => pitchOf(output), { timeout: 30_000 }).toBeCloseTo(440, -1);
    expect(stations.connections(), 'connections to the station after the join').toBe(1);
    await controls.expectPlaying();
    await expect(controls.title()).toHaveText('Night Owl FM');
    server.takeAway();
  });
});
