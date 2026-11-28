// Needs the real app: what the media element of Chromium does with a stream that drops or goes silent, and its audio graph with one that comes back with other channels
import { expect, navigate, test as base } from '../support/app';
import { expectSilence, expectTone, expectToneOnRight } from '../support/audio';
import { player } from '../support/player';
import { startToneStations } from '../support/radio-station';

const test = base.extend<{ stations: Awaited<ReturnType<typeof startToneStations>> }>({
  stations: async ({}, use) => {
    // mono first, so the graph that played one channel is the one that is handed two
    const stations = await startToneStations([{ frequency: 440, channels: 1 }, { frequency: 880 }]);
    await use(stations);
    stations.close();
  },
  // the app is pointed to these stations in place of the silent ones
  directory: async ({ stations }, use) => use(stations),
});

const failures = [
  { name: 'drops', fail: 'drop' },
  // the player waits 15 s for a stream that is silent before it asks again
  { name: 'goes silent', fail: 'stall' },
] as const;

failures.forEach(({ name, fail }) =>
  test(`asks a station that ${name} again and plays on, on both channels`, async ({ start, stations }) => {
    const { page } = await start();
    const controls = player(page);
    await navigate(page, 'Radio stations');
    await page.getByText('Night Owl FM').dblclick();
    await expectTone(page, 440);
    await expectToneOnRight(page, 440);

    stations[fail]();

    // a dropped station is back too soon to be sure of hearing the gap: see docs/app/playback-failures.md
    if (fail === 'stall') await expectSilence(page);
    await expect(async () => expectTone(page, 880)).toPass({ timeout: 45_000 });
    await expectToneOnRight(page, 880);
    await controls.expectPlaying();
  })
);
