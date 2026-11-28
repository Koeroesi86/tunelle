// Needs the real app: what Chromium raises, or does not, for each way a file of the queue goes bad
import { readFileSync, rmSync, truncateSync, writeFileSync } from 'fs';
import { join } from 'path';
import { addFolder, expect, test } from '../support/app';
import { expectTone } from '../support/audio';
import { writeTrack } from '../support/library';
import { player } from '../support/player';

const album = {
  title: 'Broken Record',
  artist: 'The Sine Waves',
  genre: 'Electronic',
  year: 2021,
  tracks: [
    { title: 'First', frequency: 440 },
    { title: 'Second', frequency: 880 },
    { title: 'Damaged', frequency: 660 },
    { title: 'Last', frequency: 550 },
  ],
};

const damages = [
  { name: 'is deleted', damage: (path: string) => rmSync(path) },
  { name: 'is cut short', damage: (path: string) => truncateSync(path, Math.floor(readFileSync(path).length / 10)) },
  { name: 'is overwritten with no audio', damage: (path: string) => writeFileSync(path, Buffer.alloc(readFileSync(path).length, 0x5a)) },
];

damages.forEach(({ name, damage }) =>
  test(`plays on to the next track when a file of the queue ${name}`, async ({ start }, testInfo) => {
    const { page } = await start();
    const folder = testInfo.outputPath('music');
    album.tracks.forEach((_, index) => writeTrack(folder, album, index));
    await addFolder(page, folder, album.tracks.length);
    const controls = player(page);

    await controls.playAlbum(album.title);
    await expectTone(page, 440);
    // the player holds the second track already, the third is not read yet
    damage(join(folder, '3-damaged.flac'));
    await controls.skipToEnd();
    await expectTone(page, 880);
    await controls.skipToEnd();

    // a file that is cut short is loaded again at the length that it has, so the next track follows where its data ends (docs/app/playback-failures.md)
    await expect(async () => expectTone(page, 550)).toPass({ timeout: 20_000 });
    await expect(controls.title()).toHaveText('Last');
    await controls.expectPlaying();
  })
);

test('stops when the last file of the queue is cut short', async ({ start }, testInfo) => {
  const { page } = await start();
  const folder = testInfo.outputPath('music');
  const cut = { ...album, tracks: album.tracks.slice(0, 2) };
  cut.tracks.forEach((_, index) => writeTrack(folder, cut, index));
  await addFolder(page, folder, cut.tracks.length);
  const second = join(folder, '2-second.flac');
  truncateSync(second, Math.floor(readFileSync(second).length / 2));
  const controls = player(page);

  await controls.playAlbum(album.title);
  await expectTone(page, 440);
  await controls.skipToEnd();
  await expectTone(page, 880);

  // half of the track is there, which is over long before its full length has passed
  await expect.poll(() => page.evaluate(() => window.activeAudio?.()?.paused), { timeout: 20_000 }).toBe(true);
  await expect(controls.title()).toHaveText('Second');
});
