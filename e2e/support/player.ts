import type { Locator, Page } from '@playwright/test';
import { expect } from '@playwright/test';
import { navigate } from './app';

/** The controls of the player bar and the audio element behind them */
export const player = (page: Page) => {
  const range = (name: string) => page.locator(`[class*="PlayerControls__${name}"] input[type="range"]`);

  const setRange = (slider: Locator, value: number) =>
    slider.evaluate((input, to) => {
      if (!(input instanceof HTMLInputElement)) throw new Error('not a slider');
      input.value = `${to}`;
      input.dispatchEvent(new Event('input', { bubbles: true }));
    }, value);

  /** The length of the track, from the element or, while the engine plays, from the seek bar */
  const length = () =>
    page.evaluate(
      () => window.activeAudio?.()?.duration ?? Number(document.querySelector<HTMLInputElement>('[class*="PlayerControls__seek"] input[type="range"]')?.max)
    );

  /** Paused, by the element or, without one, by the button that offers Play */
  const isPaused = async () => {
    const element = await page.evaluate(() => window.activeAudio?.()?.paused);
    return element ?? (await page.getByTitle('Play', { exact: true }).isVisible());
  };

  return {
    play: () => page.getByTitle('Play', { exact: true }).click(),
    pause: () => page.getByTitle('Pause', { exact: true }).click(),
    next: () => page.getByTitle('Next', { exact: true }).click(),
    previous: () => page.getByTitle('Previous', { exact: true }).click(),
    repeat: () => page.getByTitle('Repeat', { exact: true }).click(),
    mute: () => page.getByRole('button', { name: 'Mute' }).click(),
    unmute: () => page.getByRole('button', { name: 'Unmute' }).click(),
    // the volume reaches the audio element a moment after the slider moved, and a level measured before that is the old one
    setVolume: async (volume: number) => {
      await setRange(range('volume'), volume);
      await expect.poll(() => page.evaluate(() => window.activeAudio?.()?.volume)).toBeCloseTo(volume, 2);
    },
    seekTo: (seconds: number) => setRange(range('seek'), seconds),
    /** Plays the album from its tile in Albums */
    playAlbum: async (title: string) => {
      await navigate(page, 'Albums');
      await page.getByRole('button', { name: `Play ${title}` }).click();
    },
    /** The title in the player bar */
    title: () => page.locator('[class*="PlayerControls__title"]'),
    /** The position: of the audio element, or of the seek bar while the engine plays, as it has no element */
    currentTime: () =>
      page.evaluate(
        () =>
          window.activeAudio?.()?.currentTime ?? Number(document.querySelector<HTMLInputElement>('[class*="PlayerControls__seek"] input[type="range"]')?.value)
      ),
    /** Jumps to the last seconds of the track, so its end does not take the length of the track to reach */
    skipToEnd: async (secondsLeft = 0.7) => {
      // the length is not known until the element has read the file, and the seek bar has it with the track
      await expect.poll(() => length()).toBeGreaterThan(secondsLeft);
      const to = (await length()) - secondsLeft;
      const jumped = await page.evaluate((seconds) => {
        const element = window.activeAudio?.();
        if (element) element.currentTime = seconds;
        return !!element;
      }, to);
      if (!jumped) await setRange(range('seek'), to);
    },
    expectPlaying: () => expect.poll(isPaused).toBe(false),
    expectPaused: () => expect.poll(isPaused).toBe(true),
  };
};
