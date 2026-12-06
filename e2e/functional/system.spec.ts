// Needs the real app: the content policy as Chromium applies it
import { expect, test } from '../support/app';

// the header is tried in electron/protocols/tunelle-protocol.test.ts; what stays here is that Chromium refuses a script that is written into the page
test('refuses an inline script that is written into the page', async ({ session: { page } }) => {
  const ran = await page.evaluate(() => {
    document.body.append(Object.assign(document.createElement('script'), { textContent: 'globalThis.inlineScriptRan = true' }));
    return Reflect.get(globalThis, 'inlineScriptRan') === true;
  });

  expect(ran).toBe(false);
});
