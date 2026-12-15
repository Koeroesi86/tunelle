// Needs the real app: Chromium and Electron telling the main process that the page let a request go
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { addFolder, expect, test as base } from '../support/app';
import { expectTone } from '../support/audio';
import { player } from '../support/player';
import { decodedFiles, wholeDecodesFolder } from '../support/resources';

const fixture = (name: string) => readFileSync(join(__dirname, '..', 'fixtures', 'mp3', name));

/** The MP3 without its first frame, which holds the `Info` header of stereo 44.1 kHz */
const withoutInfoFrame = (bytes: Buffer) => {
  const start = bytes.indexOf('Info') - 36;
  const bitrates = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320];
  const length = Math.floor((144 * bitrates[bytes[start + 2] >> 4] * 1000) / 44100) + ((bytes[start + 2] >> 1) & 1);
  return Buffer.concat([bytes.subarray(0, start), bytes.subarray(start + length)]);
};

/** An album of five long tracks of 440 Hz and a short last one of 880 Hz; named before `start`, so it is removed after the app has quit */
const test = base.extend<{ longAlbum: string }>({
  longAlbum: async ({}, use) => {
    const folder = mkdtempSync(join(tmpdir(), 'tunelle-e2e-long-'));
    // the MP3 frames repeated: a track that ffmpeg takes about a second or more to decode as a whole, longer than the skips take.
    // Without its Info frame the length is a guess, so the track takes the whole decode and not the windows (docs/app/decoder-lossy-windows.md)
    const long = Buffer.concat(Array.from({ length: 600 }, () => withoutInfoFrame(fixture('1-concert-a.mp3'))));
    Array.from({ length: 5 }, (_, index) => writeFileSync(join(folder, `1-long-${index}.mp3`), long));
    writeFileSync(join(folder, '2-octave-up.mp3'), withoutInfoFrame(fixture('2-octave-up.mp3')));
    await use(folder);
    rmSync(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  },
});

// That the page letting a request go reaches the main process is a thing of Chromium and Electron, which a signal made by a test does not show (docs/app/tunelle-protocol.md)
test('stops the decodes of the tracks that were skipped, and starts the current one', async ({ longAlbum, start }) => {
  // the measurement of the loudness decodes tracks too, so it waits until after the test
  const { app, page } = await start({ env: { TUNELLE_LOUDNESS_IDLE_SECONDS: '3600' } });
  await addFolder(page, longAlbum, 6);
  const cache = await wholeDecodesFolder(app);
  // on macOS and Windows the folder is shared with the other runs of the machine
  const before = new Set(decodedFiles(cache));
  const controls = player(page);

  await controls.playAlbum('Encoder Delay');
  for (const _ of Array.from({ length: 5 })) await controls.next();
  await expectTone(page, 880);

  // a skipped decode that went on would add its copy, or leave its part file while it runs
  await expect.poll(() => decodedFiles(cache).filter((name) => !before.has(name))).toEqual([expect.stringMatching(/\.wav$/)]);
});
