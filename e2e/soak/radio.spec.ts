// Needs the real app: what minutes of one stream do in Chromium to the media element, its buffer and the audio graph, on each of the two channels
import { expect, navigate, test as base } from '../support/app';
import { clearProbe, expectTone, expectToneOnRight, listenToBoth } from '../support/audio';
import { player } from '../support/player';
import { startToneStations } from '../support/radio-station';

const minutes = Number(process.env.SOAK_RADIO_MINUTES ?? 10);
const stretchSeconds = 30;
const stretches = Math.ceil((minutes * 60) / stretchSeconds);
const frequency = 440;

const test = base.extend<{ stations: Awaited<ReturnType<typeof startToneStations>> }>({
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
