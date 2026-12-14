// Needs the real app: that the page, its IPC, the main process and the engine binary play a track of the library together
import { execFileSync } from 'child_process';
import { closeSync, fstatSync, mkdtempSync, openSync, readSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join, resolve } from 'path';
import { addFolder, expect, navigate, test, ui } from '../support/app';
import { albums } from '../support/library';
import { player } from '../support/player';

const manifest = resolve(__dirname, '../../native/engine/Cargo.toml');
const binary = resolve(manifest, '../target/debug', process.platform === 'win32' ? 'tunelle-engine.exe' : 'tunelle-engine');
const rate = 44_100;
/** Half a second of the file output: stereo, 32 bit float */
const halfSecond = (rate / 2) * 2 * 4;

const sizeOf = (file: string) => {
  const handle = openSync(file, 'r');
  const { size } = fstatSync(handle);
  closeSync(handle);
  return size;
};

/** The pitch of the left channel in the last half second that the engine wrote, from its rising zero crossings */
const pitchOf = (file: string) => {
  const bytes = Buffer.alloc(halfSecond);
  const handle = openSync(file, 'r');
  const { size } = fstatSync(handle);
  const read = readSync(handle, bytes, 0, halfSecond, Math.max(0, size - (size % 8) - halfSecond));
  closeSync(handle);
  if (read < halfSecond) return 0;

  const left = Array.from({ length: halfSecond / 8 }, (_, frame) => bytes.readFloatLE(frame * 8));
  return left.filter((sample, index) => sample >= 0 && left[index - 1] < 0).length * 2;
};

test.describe('the native engine', () => {
  const folder = mkdtempSync(join(tmpdir(), 'tunelle-e2e-engine-'));

  test.beforeAll(() => {
    test.setTimeout(300_000);
    execFileSync('cargo', ['build', '--manifest-path', manifest], { stdio: 'inherit' });
  });

  test.afterAll(() => rmSync(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));

  test('plays, skips, pauses and resumes what the player controls say', async ({ music, start }) => {
    const output = join(folder, 'out.pcm');
    const { page } = await start({
      env: { TUNELLE_ENGINE: binary, TUNELLE_ENGINE_OUTPUT: `file:${output}`, TUNELLE_ENGINE_REALTIME: '1' },
    });
    await addFolder(page, music, albums.flatMap((album) => album.tracks).length);
    await navigate(page, 'Settings');
    await page.getByRole('switch', { name: ui('Native audio engine (experimental)') }).click();
    const controls = player(page);

    await controls.playAlbum('Pitch Perfect');
    await expect.poll(() => pitchOf(output)).toBeCloseTo(440, -1);

    await controls.next();
    await expect(controls.title()).toHaveText('Octave Up');
    await expect.poll(() => pitchOf(output)).toBeCloseTo(880, -1);

    await controls.pause();
    // paused once the file has the same size in two reads that are apart
    let written = -1;
    await expect
      .poll(
        () => {
          const before = written;
          written = sizeOf(output);
          return written - before;
        },
        { intervals: [500] }
      )
      .toBe(0);

    await controls.play();
    await expect.poll(() => sizeOf(output)).toBeGreaterThan(written);
    await expect.poll(() => pitchOf(output)).toBeCloseTo(880, -1);
  });
});
