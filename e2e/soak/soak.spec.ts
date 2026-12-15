// Needs the real app: what builds up over hundreds of changes of track in its processes, the engine's too, memory, handles, files and audio
import type { Page } from '@playwright/test';
import { cpSync, mkdtempSync, readdirSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { longestSilence, overlapOf } from '../../scripts/tooling/audio-joins';
import { joinFaults, leaksIn, type Joins, type Sample } from '../../scripts/tooling/soak-judge';
import { addFolder, expect, navigate, test as base, ui, type Session } from '../support/app';
import { clearProbe, expectTone } from '../support/audio';
import { buildEngine, engineEnv, engineProcesses, pitchOf, sizeOf, toggleEngine, whenStill } from '../support/engine';
import { like, playOnlineLiked } from '../support/favourites';
import { writeTrack } from '../support/library';
import { player } from '../support/player';
import { childProcesses, decodedFiles, takeSample, wholeDecodesFolder } from '../support/resources';
import { startToneStations } from '../support/radio-station';
import { installSecondOutput } from '../support/second-output';
import { addSubsonic, startSubsonic } from '../support/subsonic-server';

// a round is some 30 changes of track, and later 4 changes of the output; the first one of each fills the caches and is not judged
const rounds = Number(process.env.SOAK_ROUNDS ?? 10);
const skipsPerAlbum = 8;

const generated = { title: 'Three in a Row', artist: 'The Sine Waves', genre: 'Electronic', year: 2020 };
const frequencies = [440, 880, 1320];
const tracks = frequencies.map((frequency) => ({ title: `Tone ${frequency}`, frequency }));
// a window decodes FLAC, the whole of WMA and MP3 is decoded to a file
const fixtures = [
  { format: 'wma', title: 'Windows Media' },
  { format: 'mp3', title: 'Encoder Delay' },
];
const albums = [generated.title, ...fixtures.map(({ title }) => title)];

// what a number may rise by from the first third of the run to the last one. See docs/development/soak-run.md
const limits: Sample = {
  processes: 1,
  mainResources: 5,
  mainArrayBuffersMb: 30,
  // the page keeps media of the tracks it played, up to a level: see docs/development/soak-run.md
  totalMb: 250,
  rendererHeapMb: 10,
  mainHeapMb: 10,
  domNodes: 200,
  listeners: 60,
  audioContexts: 0,
  cacheFiles: 0,
  ...(process.platform === 'linux' ? { openFiles: 8 } : {}),
};

/**
 * Waits until one element plays, and not the end of its track: the change of track is over. With `secondsLeft` that element jumps there, in the same step,
 * as the page may change the track between two
 */
const settled = (page: Page, secondsLeft?: number) =>
  expect
    .poll(
      () =>
        page.evaluate((left) => {
          const playing = Array.from(document.querySelectorAll('audio')).filter((element) => !element.paused);
          const [element] = playing;
          const ready = playing.length === 1 && Number.isFinite(element.duration) && element.duration - element.currentTime > 1.5;
          if (ready && left !== undefined) element.currentTime = element.duration - left;
          return ready || playing.map((other) => `${other.currentTime} of ${other.duration}: ${other.src}`);
        }, secondsLeft),
      { message: 'one element that plays' }
    )
    .toBe(true);

/** The track plays to its end from here, so the next one is handed the output as in a listening */
const playOut = async (page: Page) => {
  const title = player(page).title();
  await settled(page);
  const before = (await title.textContent()) ?? '';
  await settled(page, 1.2);
  await expect(title).not.toHaveText(before);
};

/** Changes that leave a decode or a window before it was done */
const hurry = async (page: Page) => {
  const controls = player(page);
  await controls.next();
  await controls.next();
  await controls.next();
  await controls.previous();
  await settled(page);
};

const changeTracksOf = async (page: Page, album: string) => {
  await player(page).playAlbum(album);
  for (let skip = 0; skip < skipsPerAlbum; skip += 1) await playOut(page);
  await hurry(page);
};

/** Records the three changes of the generated album, the last one back to its start */
const recordJoins = async (page: Page): Promise<Joins> => {
  await player(page).playAlbum(generated.title);
  await page.evaluate(() => window.listenWithProbe?.(true));
  await clearProbe(page);
  await expectTone(page, frequencies[0]);
  await page.evaluate(() => window.startRecording?.());
  const order = [...frequencies, frequencies[0]];
  for (const frequency of order.slice(1)) {
    await clearProbe(page);
    await expectTone(page, frequency);
  }

  const samples = (await page.evaluate(() => window.recordedSamples?.())) ?? [];
  const sampleRate = (await page.evaluate(() => window.audioProbe?.sampleRate)) ?? 0;
  await page.evaluate(() => window.stopRecording?.());
  return {
    silence: longestSilence(samples, sampleRate),
    overlaps: order.slice(1).map((frequency, index) => overlapOf(samples, sampleRate, [order[index], frequency])),
  };
};

/** To the second output, unplugged, plugged in again and back to the default: four contexts one after the other */
const switchOutputs = async (page: Page) => {
  const rate = () => page.evaluate(() => window.audioProbe?.sampleRate ?? 0);
  const defaultRate = await rate();
  const heardAt = async (expected: number) => {
    await expect.poll(rate).toBe(expected);
    await clearProbe(page);
    // the album repeats, so one of its tones comes
    await expect.poll(() => page.evaluate(() => window.audioProbe?.windows.some((window) => window.rms > 0.01))).toBe(true);
  };
  const choose = (label: string) => page.getByRole('combobox', { name: 'Output device' }).selectOption({ label });

  await page.evaluate(() => window.listenWithProbe?.(true));
  await navigate(page, 'Settings');
  await choose('Second output');
  await heardAt(96000);
  await page.evaluate(() => window.unplugSecondOutput?.());
  await heardAt(defaultRate);
  await page.evaluate(() => window.plugSecondOutput?.());
  await heardAt(96000);
  await choose('System default');
  await heardAt(defaultRate);
};

/** Changes of track in every album, and the recording of those of the generated one */
const changeTracks = async (page: Page) => {
  // the probe that is not read keeps every window it heard, which would count as memory of the page
  await page.evaluate(() => window.listenWithProbe?.(false));
  for (const album of albums) await changeTracksOf(page, album);
  return recordJoins(page);
};

const changeOutputs = async (page: Page) => {
  await player(page).playAlbum(generated.title);
  await switchOutputs(page);
};

/** The numbers of the app at rest: paused, with no decoder running and no half written file left; `resident` is what stays running beside them */
const sampleAtRest = async ({ app, page }: Session, resident = 0) => {
  const cache = await wholeDecodesFolder(app);
  await player(page).pause();
  await expect.poll(() => childProcesses(app), { message: 'no decoder is left running', timeout: 60_000 }).toBe(resident);
  await expect.poll(() => decodedFiles(cache).filter((file) => file.endsWith('.part')), { timeout: 60_000 }).toEqual([]);
  await navigate(page, 'Albums');
  await page.evaluate(() => window.listenWithProbe?.(false));
  await clearProbe(page);
  return takeSample(app, page, cache);
};

/** Plays the rounds, each followed by a reading; the first one fills the caches and the pools, so it is not in the answer */
const playRounds = async <T>(session: Session, play: (page: Page) => Promise<T>, takeNumbers: (session: Session) => Promise<Sample> = sampleAtRest) => {
  const results: { played: T; sample: Sample }[] = [];
  for (let round = 0; round <= rounds; round += 1) {
    const played = await play(session.page);
    const sample = await takeNumbers(session);
    console.log(JSON.stringify({ round, ...sample, ...played }));
    results.push({ played, sample });
  }
  return results.slice(1);
};

const engineLimits: Sample = { ...limits, engineMb: 10, ...(process.platform === 'linux' ? { engineOpenFiles: 2 } : {}) };

/** The position jumps to shortly before the end, and the next track takes over by itself */
const playOutOnEngine = async (page: Page) => {
  const title = player(page).title();
  const before = (await title.textContent()) ?? '';
  await player(page).seekTo(2.5);
  await expect(title).not.toHaveText(before, { timeout: 30_000 });
};

const grows = async (output: string) => {
  const written = sizeOf(output);
  await expect.poll(() => sizeOf(output), { message: 'the engine writes', timeout: 30_000 }).toBeGreaterThan(written);
};

const changeEngineAlbum = async (page: Page, album: string, output: string) => {
  const controls = player(page);
  await controls.playAlbum(album);
  await grows(output);
  for (let skip = 0; skip < skipsPerAlbum; skip += 1) await playOutOnEngine(page);
  await controls.next();
  await controls.next();
  await controls.next();
  await controls.previous();
  await grows(output);
};

/** Changes of track in every album, mono ones after stereo ones, so the output is opened at another format */
const changeEngineTracks = (output: string) => async (page: Page) => {
  for (const album of albums) await changeEngineAlbum(page, album, output);
  await player(page).playAlbum(generated.title);
  await expect.poll(() => frequencies.some((frequency) => Math.abs(pitchOf(output) - frequency) < 10), { timeout: 30_000 }).toBe(true);
};

const toggleBitPerfect = async (page: Page, output: string) => {
  await page.getByRole('switch', { name: ui('Bit-perfect output') }).click();
  await player(page).play();
  await grows(output);
};

/** To Web Audio and back, and bit-perfect on and off: each pauses, and the same engine plays on */
const changeEngineOutput = (output: string) => async (page: Page) => {
  const controls = player(page);
  await controls.playAlbum(generated.title);
  await grows(output);
  await toggleEngine(page);
  await whenStill(output);
  await controls.play();
  await settled(page);
  await controls.pause();
  await toggleEngine(page);
  await controls.play();
  await grows(output);
  // on, and off again for the next round
  await toggleBitPerfect(page, output);
  await toggleBitPerfect(page, output);
};

const engineSample = async (session: Session) => {
  const sample = await sampleAtRest(session, 1);
  const engines = await engineProcesses(session.app);
  expect(engines, 'engines of the app').toHaveLength(1);
  const [{ pid, mb }] = engines;
  return {
    ...sample,
    enginePid: pid,
    engineMb: mb,
    ...(process.platform === 'linux' ? { engineOpenFiles: readdirSync(`/proc/${pid}/fd`).length } : {}),
  };
};

// asked for before `start`, so the folders are removed after the app has quit: Windows does not remove a file that is held open
const test = base.extend<{ folders: { music: string; cache: string } }>({
  folders: async ({}, use) => {
    const folders = { music: mkdtempSync(join(tmpdir(), 'tunelle-soak-music-')), cache: mkdtempSync(join(tmpdir(), 'tunelle-soak-cache-')) };
    await use(folders);
    Object.values(folders).forEach((folder) => rmSync(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));
  },
});

test(`holds on to nothing more over ${rounds} rounds of changes of track and as many of output`, async ({ folders: { music, cache }, start }) => {
  tracks.forEach((_, index) => writeTrack(music, { ...generated, tracks }, index, 4));
  fixtures.forEach(({ format }) => cpSync(join(__dirname, '..', 'fixtures', format), join(music, format), { recursive: true }));

  // the cache of the decoder in a folder of this run, on Linux and Windows; macOS keeps it in the temp folder of the user
  const session = await start({ bypassCSP: true, env: { XDG_CACHE_HOME: cache, TEMP: cache, TMP: cache } });
  const { page } = session;
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.addInitScript(installSecondOutput);
  await page.reload();
  await addFolder(page, music, tracks.length + fixtures.length * 2);
  const controls = player(page);
  await controls.playAlbum(generated.title);
  await controls.repeat();

  // the changes of track first, without one of the output: that makes the audio elements again, and what had built up on them goes with them
  const tracksPlayed = await playRounds(session, changeTracks);
  const outputsChanged = await playRounds(session, changeOutputs);

  expect(errors, 'errors of the page').toEqual([]);
  // without a file there, the limit of the cache and the wait for its part files would say nothing
  expect(Math.min(...tracksPlayed.map(({ sample }) => sample.cacheFiles)), 'decoded files in the cache').toBeGreaterThan(0);
  const leaksOf = (results: { sample: Sample }[]) =>
    leaksIn(
      results.map(({ sample }) => sample),
      limits
    );
  expect.soft(leaksOf(tracksPlayed), 'what built up over the changes of track').toEqual([]);
  expect.soft(leaksOf(outputsChanged), 'what built up over the changes of output').toEqual([]);
  expect.soft(joinFaults(tracksPlayed.map(({ played }) => played)), 'the changes of track').toEqual([]);
});

test(`keeps one native engine that holds on to nothing more over ${rounds} rounds of changes of track and as many of output`, async ({
  folders: { music, cache },
  start,
}) => {
  buildEngine();
  tracks.forEach((_, index) => writeTrack(music, { ...generated, tracks }, index, 4));
  fixtures.forEach(({ format }) => cpSync(join(__dirname, '..', 'fixtures', format), join(music, format), { recursive: true }));
  const output = join(cache, 'engine.pcm');

  const session = await start({ env: { ...engineEnv(output), XDG_CACHE_HOME: cache, TEMP: cache, TMP: cache } });
  const { page } = session;
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await addFolder(page, music, tracks.length + fixtures.length * 2);
  await toggleEngine(page);
  const controls = player(page);
  await controls.playAlbum(generated.title);
  await controls.repeat();

  const tracksPlayed = await playRounds(session, changeEngineTracks(output), engineSample);
  const outputsChanged = await playRounds(session, changeEngineOutput(output), engineSample);

  expect(errors, 'errors of the page').toEqual([]);
  const samples = [...tracksPlayed, ...outputsChanged].map(({ sample }) => sample);
  expect(new Set(samples.map(({ enginePid }) => enginePid)).size, 'engines that were started').toBe(1);
  expect
    .soft(
      leaksIn(
        tracksPlayed.map(({ sample }) => sample),
        engineLimits
      ),
      'what built up over the changes of track'
    )
    .toEqual([]);
  expect
    .soft(
      leaksIn(
        outputsChanged.map(({ sample }) => sample),
        engineLimits
      ),
      'what built up over the changes of output'
    )
    .toEqual([]);
});

const stationTone = 1320;
const joinTest = test.extend<{ stations: Awaited<ReturnType<typeof startToneStations>> }>({
  stations: async ({}, use) => {
    const stations = await startToneStations([{ frequency: stationTone }]);
    await use(stations);
    stations.close();
  },
  // the app is pointed to this station in place of the silent ones
  directory: async ({ stations }, use) => use(stations),
});

joinTest(
  `keeps one native engine that holds on to nothing more over ${rounds} joins of a station behind a track`,
  async ({ folders: { cache }, start, stations }) => {
    buildEngine();
    const server = await startSubsonic();
    const output = join(cache, 'engine.pcm');
    const session = await start({ env: engineEnv(output) });
    const { page } = session;
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await toggleEngine(page);
    await addSubsonic(page, server.url);
    await like(page, 'Far Away');
    await navigate(page, 'Radio stations');
    await like(page, 'Night Owl FM');
    const controls = player(page);

    // the album, then the station, which joins after the last track and is connected once for each round
    const joinStation = async () => {
      const before = stations.connections();
      await playOnlineLiked(page);
      await expect(controls.title()).toHaveText('Remote A');
      await controls.seekTo(29);
      await expect(controls.title()).toHaveText('Remote Octave');
      expect(stations.connections(), 'connections to the station while the track plays').toBe(before);
      await controls.skipToEnd(8);
      await expect.poll(() => stations.connections(), { timeout: 30_000 }).toBe(before + 1);
      await expect.poll(() => pitchOf(output), { timeout: 30_000 }).toBeCloseTo(stationTone, -1);
      return { connections: stations.connections() };
    };

    const joined = await playRounds(session, joinStation, engineSample);
    server.takeAway();

    expect(errors, 'errors of the page').toEqual([]);
    expect(new Set(joined.map(({ sample }) => sample.enginePid)).size, 'engines that were started').toBe(1);
    expect(
      leaksIn(
        joined.map(({ sample }) => sample),
        engineLimits
      ),
      'what built up over the joins'
    ).toEqual([]);
  }
);
