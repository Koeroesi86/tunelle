// Needs the real app: what minutes of one stream do in Chromium or in the native engine to the media element, its buffer, the audio graph, the engine's queue and the stream of a sound device, on each of the two channels
import { mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { expect, navigate, test as base } from '../support/app';
import { clearProbe, expectTone, expectToneOnRight, listenToBoth } from '../support/audio';
import { buildEngine, channelsSince, engineEnv, engineProcesses, pitchOf, toggleEngine } from '../support/engine';
import { buildDeviceEngine, hasSoundServer, openNullSink } from '../support/null-sink';
import { player } from '../support/player';
import { startToneStations } from '../support/radio-station';

const minutes = Number(process.env.SOAK_RADIO_MINUTES ?? 10);
const stretchSeconds = 30;
const stretches = Math.ceil((minutes * 60) / stretchSeconds);
const frequency = 440;

const test = base.extend<{ stations: Awaited<ReturnType<typeof startToneStations>>; sink: ReturnType<typeof openNullSink> | undefined }>({
  sink: async ({}, use) => {
    const sink = hasSoundServer() ? openNullSink() : undefined;
    await use(sink);
    sink?.close();
  },
  stations: async ({}, use) => {
    // longer than the test listens, so the stream does not end before it does
    const stations = await startToneStations([{ frequency }], minutes * 60 + 120);
    await use(stations);
    stations.close();
  },
  // the app is pointed to this station in place of the silent ones
  directory: async ({ stations }, use) => use(stations),
});

test(`plays one station on both channels for ${minutes} minutes`, async ({ start, stations }) => {
  const { page } = await start();
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await navigate(page, 'Radio stations');
  await page.getByText('Night Owl FM').dblclick();
  await expectTone(page, frequency);
  await expectToneOnRight(page, frequency);
  await clearProbe(page);

  for (let stretch = 1; stretch <= stretches; stretch += 1) {
    const { left, right, apart } = await listenToBoth(page, stretchSeconds);
    console.log(JSON.stringify({ stretch, left, right, apart }));
    const when = `in the ${stretchSeconds} s up to ${stretch * stretchSeconds} s`;
    expect(apart, `windows with channels of different levels ${when}`).toBe(0);
    expect(Math.min(left.rms, right.rms), `the level of the quieter channel ${when}`).toBeGreaterThan(0.1);
    expect(left.frequency, `the tone on the left ${when}`).toBeCloseTo(frequency, -1);
    expect(right.frequency, `the tone on the right ${when}`).toBeCloseTo(frequency, -1);
  }

  // a new connection would start the stream over, and the minutes with it
  expect(stations.connections(), 'connections to the station').toBe(1);
  await player(page).expectPlaying();
  expect(errors, 'errors of the page').toEqual([]);
});

test(`plays one station on both channels of the native engine for ${minutes} minutes`, async ({ start, stations }) => {
  test.setTimeout(minutes * 60_000 + 300_000);
  buildEngine();
  const folder = mkdtempSync(join(tmpdir(), 'tunelle-soak-engine-radio-'));
  const output = join(folder, 'station.pcm');
  const { page } = await start({ env: engineEnv(output) });
  await toggleEngine(page);
  await navigate(page, 'Radio stations');
  await page.getByText('Night Owl FM').dblclick();
  await expect.poll(() => pitchOf(output), { timeout: 30_000 }).toBeCloseTo(frequency, -1);

  let from = channelsSince(output, 0).end;
  for (let stretch = 1; stretch <= stretches; stretch += 1) {
    await new Promise((done) => setTimeout(done, stretchSeconds * 1000));
    const { end, frames, left, right, apart } = channelsSince(output, from);
    from = end;
    console.log(JSON.stringify({ stretch, frames, left, right, apart }));
    const when = `in the ${stretchSeconds} s up to ${stretch * stretchSeconds} s`;
    // the file is written in real time, so a starved engine writes fewer frames than the seconds hold
    expect(frames, `frames written ${when}`).toBeGreaterThan(stretchSeconds * 44_100 * 0.98);
    expect(apart, `frames with channels of different levels ${when}`).toBe(0);
    expect(Math.min(left, right), `the level of the quieter channel ${when}`).toBeGreaterThan(0.1);
    expect(pitchOf(output), `the tone ${when}`).toBeCloseTo(frequency, -1);
  }

  expect(stations.connections(), 'connections to the station').toBe(1);
  await player(page).expectPlaying();
  rmSync(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

test(`plays one station on a sound device without a dropout for ${minutes} minutes`, async ({ start, stations, sink }) => {
  // only Linux has a device that nobody hears to record: elsewhere the file output above stands in
  if (!sink) return test.skip(true, 'needs pactl and a sound server');
  test.setTimeout(minutes * 60_000 + 600_000);
  buildDeviceEngine();
  const { app, page } = await start({ env: sink.env });
  await toggleEngine(page);
  await navigate(page, 'Radio stations');
  await page.getByText('Night Owl FM').dblclick();
  await expect.poll(() => sink.take().left, { timeout: 30_000, intervals: [1000] }).toBeGreaterThan(0.1);
  // the first second of a stream is not judged: the sink ran before the sound came
  await new Promise((done) => setTimeout(done, 1000));
  sink.take();
  const [engine] = await engineProcesses(app);

  for (let stretch = 1; stretch <= stretches; stretch += 1) {
    await new Promise((done) => setTimeout(done, stretchSeconds * 1000));
    const heard = sink.take();
    const engines = await engineProcesses(app);
    console.log(JSON.stringify({ stretch, ...heard, engines }));
    const when = `in the ${stretchSeconds} s up to ${stretch * stretchSeconds} s`;
    expect(heard.dropouts, `silences of 5 ms or more ${when}, the longest ${heard.longestMs} ms`).toBe(0);
    expect(heard.seconds, `seconds recorded ${when}`).toBeGreaterThan(stretchSeconds * 0.98);
    expect(heard.apart, `frames with channels of different levels ${when}`).toBe(0);
    expect(Math.min(heard.left, heard.right), `the level of the quieter channel ${when}`).toBeGreaterThan(0.1);
    expect(
      engines.map(({ pid }) => pid),
      `the engine ${when}`
    ).toEqual([engine.pid]);
    expect(engines[0].mb, `megabytes of the engine ${when}`).toBeLessThan(engine.mb + 5);
  }

  expect(stations.connections(), 'connections to the station').toBe(1);
  await player(page).expectPlaying();
});
