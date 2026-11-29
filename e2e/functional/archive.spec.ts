// Needs the real app: a track found on the page of the Internet Archive, decoded, playing and seeking in Chromium (formats, hosts and failures: the tests of electron/services/sources/)
import { startArchive } from '../support/archive-server';
import { expect, navigate, test } from '../support/app';
import { clearProbe, expectTone } from '../support/audio';
import { player } from '../support/player';

test('finds a show on the Internet Archive page, credits it and plays and seeks its FLAC track', async ({ start }) => {
  const archive = await startArchive();
  const { page } = await start({ env: { TUNELLE_ARCHIVE_URL: archive.url } });
  const controls = player(page);

  await navigate(page, 'Live Music Archive');
  await page.getByLabel('Search the Internet Archive').fill('far field');
  await page.getByText('Far Field Live', { exact: true }).filter({ visible: true }).click();

  const album = page.getByRole('dialog', { name: 'Far Field Live' });
  await expect(album.getByText('FLAC', { exact: true })).toBeVisible();
  await expect(album.getByText('From the Internet Archive')).toBeVisible();
  await expect(album.getByRole('heading', { name: 'Rights notice of Far Field' })).toBeVisible();
  await expect(album.getByText('No commercial gain may be sought.')).toBeVisible();
  await album.getByRole('button', { name: 'Play album' }).click();

  await expect(controls.title()).toHaveText('Archive Tone');
  await expectTone(page, 440);
  await expect.poll(() => archive.sent).toContain('/download/farfield2024-05-01/farfield-01.flac');

  await controls.seekTo(20);

  await expect.poll(() => controls.currentTime()).toBeGreaterThanOrEqual(20);
  await clearProbe(page);
  await expectTone(page, 440);
  archive.close();
});
