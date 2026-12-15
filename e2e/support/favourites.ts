import type { Page } from '@playwright/test';
import { navigate, ui } from './app';

/** Likes what the row or tile that says the text shows: the heart of the nearest parent that has exactly one */
export const like = (page: Page, text: string) =>
  page.evaluate(
    ({ label, heart }) => {
      const visible = (element: Element) => element instanceof HTMLElement && element.offsetParent !== null;
      const found = Array.from(document.body.querySelectorAll('*')).find(
        (candidate) => !candidate.children.length && visible(candidate) && candidate.textContent?.trim() === label
      );
      let element = found ?? null;
      while (element && element.querySelectorAll(heart).length !== 1) element = element.parentElement;
      element?.querySelector<HTMLElement>(heart)?.click();
    },
    { label: text, heart: `[aria-label="${ui('Add to favourites')}"]` }
  );

/** Plays the online favourites in the order of their names, as one queue */
export const playOnlineLiked = async (page: Page) => {
  await navigate(page, 'Liked');
  await page
    .getByRole('group', { name: ui('Source') })
    .getByRole('button', { name: ui('Online') })
    .click();
  await page.locator('select[class*="FavouritesView__order"]').selectOption({ label: ui('Name') });
  await page
    .getByRole('button', { name: ui('Play all online') })
    .filter({ visible: true })
    .click();
};
