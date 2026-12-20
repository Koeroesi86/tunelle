// Needs the real app: Chromium moves the focus on Tab and Enter, and the audio element and the window key handlers answer the keys
import type { Locator, Page } from '@playwright/test';
import { expect, navigate, test, ui } from '../support/app';
import { expectSilence, expectTone } from '../support/audio';
import { albums } from '../support/library';

const shown = (page: Page, name: string) =>
  page
    .getByRole('button', { name: ui(name), exact: true })
    .filter({ visible: true })
    .first();

/** Takes the focus off whatever has it, as a person who is done with a control and wants the keys of the player */
const leaveFocus = (page: Page) => page.evaluate(() => (document.activeElement instanceof HTMLElement ? document.activeElement.blur() : undefined));

const volume = (page: Page) => page.evaluate(() => window.activeAudio?.()?.volume ?? Number.NaN);

/** Tab through a dialog twice around: the focus has to stay in it every time */
const tabStaysIn = async (page: Page, dialog: Locator) => {
  for (let step = 0; step < 12; step += 1) {
    await page.keyboard.press('Tab');
    expect(await dialog.evaluate((element) => element.contains(document.activeElement))).toBe(true);
  }
};

test('plays, pauses and changes the volume with the keyboard alone', async ({ session: { page } }) => {
  await navigate(page, 'Albums');
  await page.getByRole('button', { name: `Play ${albums[0].title}` }).focus();
  await page.keyboard.press('Enter');
  await expectTone(page, albums[0].tracks[0].frequency);

  await leaveFocus(page);
  await page.keyboard.press('Space');
  await expectSilence(page);
  await page.keyboard.press('Space');
  await expectTone(page, albums[0].tracks[0].frequency);

  const before = await volume(page);
  await page.keyboard.press('Shift+ArrowDown');
  await expect.poll(() => volume(page)).toBeCloseTo(before - 0.05, 2);
});

test('the dialog that adds to a playlist keeps the focus in it, and gives it back on Escape', async ({ session: { page } }) => {
  await navigate(page, 'Albums');
  const opener = shown(page, 'Add to a playlist');
  await opener.focus();
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog', { name: ui('Add to playlist') });
  await expect(dialog).toBeVisible();
  await expect.poll(() => dialog.evaluate((element) => element.contains(document.activeElement))).toBe(true);

  await tabStaysIn(page, dialog);
  await page.keyboard.press('Escape');

  await expect(dialog).toBeHidden();
  await expect(opener).toBeFocused();
});

test('the question before a removal starts on the answer that keeps things, and Escape gives the focus back', async ({ session: { page } }) => {
  await navigate(page, 'Folders');
  const opener = shown(page, 'Remove');
  await opener.focus();
  await page.keyboard.press('Enter');
  const question = page.getByRole('alertdialog');
  await expect(question).toBeVisible();
  await expect(question.getByRole('button', { name: ui('Keep') })).toBeFocused();

  await tabStaysIn(page, question);
  await page.keyboard.press('Escape');

  await expect(question).toBeHidden();
  await expect(opener).toBeFocused();
});
