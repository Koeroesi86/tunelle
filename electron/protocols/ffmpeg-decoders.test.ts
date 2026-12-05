import { beforeEach, describe, expect, it, vi } from 'vitest';
import { execFile } from 'child_process';
import { logError } from '../utils/log-error';

vi.mock('child_process', () => ({ execFile: vi.fn() }));
vi.mock('electron', () => ({ app: { getPath: () => '/temp', getAppPath: () => '/app/dist', isPackaged: false } }));
vi.mock('../utils/log-error', () => ({ logError: vi.fn() }));

const answer = (error: Error | null, stdout: string) =>
  vi
    .mocked(execFile)
    .mockImplementationOnce(((_program: string, _args: string[], _options: unknown, callback: (error: Error | null, stdout: string) => void) =>
      callback(error, stdout)) as unknown as typeof execFile);

const listing = [
  'Decoders:',
  ' A..... = Audio',
  ' ------',
  ' A....D flac                 FLAC (Free Lossless Audio Codec)',
  ' A....D shorten              Shorten',
].join('\r\n');

vi.mock('../services/ffmpeg/ffmpeg-probe', () => ({ probeFfmpeg: vi.fn().mockResolvedValue({ usable: true, decoders: ['aac'], demuxers: [] }) }));

/** A module that has not asked yet */
const load = async () => {
  vi.resetModules();
  return (await import('./ffmpeg-decoders')).hasDecoder;
};

describe('hasDecoder', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv('FLATPAK_ID', '');
  });

  it('asks the bundled ffmpeg for its decoders, with a limit of time and no window', async () => {
    const hasDecoder = await load();
    answer(null, listing);

    await expect(hasDecoder('shorten')).resolves.toBe(true);

    expect(execFile).toHaveBeenCalledWith(
      expect.stringMatching(/ffmpeg(\.exe)?$/),
      ['-hide_banner', '-decoders'],
      { windowsHide: true, timeout: 20000 },
      expect.any(Function)
    );
  });

  it.each(['wmav1', 'Shorten', 'Audio', 'A....D'])('is false for %s, which is no name of the list', async (name) => {
    const hasDecoder = await load();
    answer(null, listing);

    await expect(hasDecoder(name)).resolves.toBe(false);
  });

  it('asks once, also for requests at the same time and for a decoder that is not there', async () => {
    const hasDecoder = await load();
    answer(null, listing);

    await expect(Promise.all([hasDecoder('shorten'), hasDecoder('dst')])).resolves.toEqual([true, false]);
    await expect(hasDecoder('flac')).resolves.toBe(true);
    expect(execFile).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['ends with an error', () => answer(new Error('not found'), listing)],
    [
      'can not be started',
      () =>
        vi.mocked(execFile).mockImplementationOnce(() => {
          throw new Error('not allowed');
        }),
    ],
  ])('is false when ffmpeg %s, and asks again', async (_what, fail) => {
    const hasDecoder = await load();
    fail();
    answer(null, listing);

    await expect(hasDecoder('shorten')).resolves.toBe(false);
    expect(logError).toHaveBeenCalledTimes(1);
    await expect(hasDecoder('shorten')).resolves.toBe(true);
    expect(execFile).toHaveBeenCalledTimes(2);
  });

  it('takes a decoder that only the Flatpak runtime has, and not outside a Flatpak', async () => {
    vi.stubEnv('FLATPAK_ID', 'org.example.App');
    const hasDecoder = await load();
    answer(null, listing);
    await expect(hasDecoder('aac')).resolves.toBe(true);

    vi.stubEnv('FLATPAK_ID', '');
    await expect(hasDecoder('aac')).resolves.toBe(false);
    vi.unstubAllEnvs();
  });
});
