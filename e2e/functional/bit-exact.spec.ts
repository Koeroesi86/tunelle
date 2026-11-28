// Needs the real app: the samples that Chromium decodes and sends through its media element and Web Audio graph
import type { Page } from '@playwright/test';
import { join } from 'path';
import { noiseFixtures, noiseFrames, noisePcm, type NoiseFixture } from '../../scripts/tooling/noise-fixtures';
import { expect, navigate, test } from '../support/app';
import { player } from '../support/player';

const folder = join(__dirname, '..', 'fixtures', 'noise');

// What arrives for a sample of the file. Chromium scales 16 bit above zero by 1/32767 and not 1/32768. See docs/app/bit-exact-output.md and #641
const arrivesAs = {
  16: (sample: number) => (sample < 0 ? sample / 32768 : Math.fround(sample * Math.fround(1 / 32767))),
  24: (sample: number) => sample / 2 ** 23,
};

const expectedOf = (fixture: NoiseFixture) => {
  const pcm = noisePcm(fixture);
  const width = fixture.bits / 8;
  return [0, 1].map((channel) =>
    Array.from({ length: noiseFrames }, (_, frame) => arrivesAs[fixture.bits](pcm.readIntLE((frame * 2 + channel) * width, width)))
  );
};

const recorded = (page: Page) => page.evaluate(() => [window.recordedSamples?.(0) ?? [], window.recordedSamples?.(1) ?? []]);

/** The frame of the recording where the file starts, found by its first frames, or -1 */
const startOf = (heard: number[], expected: number[]) => {
  const first = expected.slice(0, 64);
  return heard.findIndex((_, at) => first.every((sample, index) => Math.abs((heard[at + index] ?? 2) - sample) < 0.001));
};

const expectEverySample = async (page: Page, play: () => Promise<void>, fixture: NoiseFixture) => {
  const expected = expectedOf(fixture);
  await page.evaluate(() => window.startRecording?.());
  await play();
  await expect
    .poll(
      async () => {
        const [left] = await recorded(page);
        const start = startOf(left, expected[0]);
        return start !== -1 && left.length >= start + noiseFrames;
      },
      { message: `the whole of ${fixture.file} in the recording` }
    )
    .toBe(true);
  const heard = await recorded(page);
  await page.evaluate(() => window.stopRecording?.());
  const start = startOf(heard[0], expected[0]);
  const different = expected.map((samples, channel) => samples.filter((sample, frame) => heard[channel][start + frame] !== sample).length);
  expect(different, `samples of ${fixture.file} that differ, left and right`).toEqual([0, 0]);
};

test('sends every sample of a lossless file to the output', async ({ start }) => {
  const { page, openAgain } = await start({ bypassCSP: true });
  await navigate(page, 'Settings');
  await page.getByRole('radio', { name: 'Off', exact: true }).click();
  // a first file, which is not one of the recorded ones, makes the audio context: its rate says which files are not resampled
  await openAgain([join(folder, 'flac-2ch-24-96000.flac')]);
  await expect.poll(() => page.evaluate(() => window.audioProbe?.sampleRate)).toBeGreaterThan(0);
  await player(page).setVolume(1);
  const sampleRate = await page.evaluate(() => window.audioProbe?.sampleRate);
  const fixtures = noiseFixtures.filter((fixture) => fixture.file.startsWith('flac-2ch-') && fixture.sampleRate === sampleRate);
  expect(fixtures.map(({ bits }) => bits).sort(), `noise files for an output at ${sampleRate} Hz`).toEqual([16, 24]);

  for (const fixture of fixtures) await expectEverySample(page, () => openAgain([join(folder, fixture.file)]), fixture);
});
