// Needs the real app: Chromium starts the drag with the mouse and sends the drag events that the list listens to, which jsdom does not
import { expect, navigate, test } from '../support/app';
import { expectTone } from '../support/audio';
import { player } from '../support/player';

test('a track dragged up in the queue is the one that plays next', async ({ session: { page } }) => {
  const controls = player(page);
  await controls.playAlbum('Pitch Perfect');
  await expectTone(page, 440);
  await navigate(page, 'Now playing');
  const rows = page.locator('[data-reorder-index]').filter({ visible: true });
  await expect(rows).toHaveCount(3);

  await rows.nth(2).dragTo(rows.nth(1));

  await expect(rows.nth(1)).toContainText('Deep Bass');
  await controls.next();
  await expectTone(page, 100);
});

test('Alt with the arrow keys moves the focused track of the queue, and it keeps the focus', async ({ session: { page } }) => {
  const controls = player(page);
  await controls.playAlbum('Pitch Perfect');
  await expectTone(page, 440);
  await navigate(page, 'Now playing');
  const rows = page.locator('[data-reorder-index]').filter({ visible: true });
  await rows.nth(2).focus();

  await page.keyboard.press('Alt+ArrowUp');

  await expect(rows.nth(1)).toContainText('Deep Bass');
  await expect(rows.nth(1)).toBeFocused();
  await controls.next();
  await expectTone(page, 100);
});
