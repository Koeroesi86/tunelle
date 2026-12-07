import { execFile } from 'child_process';
import { realpath, stat } from 'fs/promises';
import { delimiter, join } from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { customFfmpegPath } from '../../protocols/ffmpeg-program';
import { detectedFfmpeg, detectFfmpegs } from './ffmpeg-detect';
import { probeFfmpeg } from './ffmpeg-probe';
import { canRunOnHost } from './host-launch';
import { isFlatpak } from './is-flatpak';

vi.mock('child_process', () => ({ execFile: vi.fn() }));
vi.mock('fs/promises', () => ({ realpath: vi.fn(), stat: vi.fn() }));
vi.mock('os', () => ({ homedir: () => '/home/user' }));
vi.mock('../../protocols/ffmpeg-program', () => ({ customFfmpegPath: vi.fn(), bundledDecoder: () => ({ ffmpeg: '/app/ffmpeg' }) }));
vi.mock('./ffmpeg-probe', () => ({ probeFfmpeg: vi.fn() }));
vi.mock('./host-launch', async (importOriginal) => ({ ...(await importOriginal<typeof import('./host-launch')>()), canRunOnHost: vi.fn() }));
vi.mock('./is-flatpak', () => ({ isFlatpak: vi.fn() }));

const there = new Map<string, string>();

const setPlatform = (platform: string) => Object.defineProperty(process, 'platform', { value: platform });

describe('detectFfmpegs', () => {
  const platform = process.platform;

  beforeEach(() => {
    there.clear();
    setPlatform('linux');
    vi.stubEnv('PATH', ['/opt/tools', '/usr/bin'].join(delimiter));
    vi.mocked(isFlatpak).mockReturnValue(false);
    vi.mocked(canRunOnHost).mockResolvedValue(true);
    vi.mocked(execFile).mockClear();
    vi.mocked(probeFfmpeg).mockClear();
    vi.mocked(customFfmpegPath).mockReturnValue(undefined);
    vi.mocked(realpath).mockImplementation(async (file) => {
      const real = there.get(String(file));
      if (!real) throw new Error('ENOENT');
      return real;
    });
    vi.mocked(stat).mockResolvedValue({ isFile: () => true } as Awaited<ReturnType<typeof stat>>);
    vi.mocked(probeFfmpeg).mockImplementation(async (file) => ({
      usable: file !== '/opt/real/ffmpeg-old',
      version: '7.1',
      decoders: file === '/app/ffmpeg' ? ['flac'] : ['flac', 'aac'],
      demuxers: [],
    }));
  });

  afterEach(() => {
    setPlatform(platform);
    vi.unstubAllEnvs();
  });

  it('finds the programs of PATH and the usual folders once, with what each adds to the bundled one', async () => {
    there.set(join('/opt/tools', 'ffmpeg'), '/opt/real/ffmpeg');
    there.set(join('/usr/bin', 'ffmpeg'), '/opt/real/ffmpeg');
    there.set(join('/usr/local/bin', 'ffmpeg'), '/usr/local/real');

    expect((await detectFfmpegs()).detected).toEqual([
      { path: '/opt/real/ffmpeg', version: '7.1', usable: true, reason: undefined, added: ['aac'] },
      { path: '/usr/local/real', version: '7.1', usable: true, reason: undefined, added: ['aac'] },
    ]);
    expect([detectedFfmpeg(0), detectedFfmpeg(1), detectedFfmpeg(2)]).toEqual([
      { path: '/opt/real/ffmpeg', host: false },
      { path: '/usr/local/real', host: false },
      undefined,
    ]);
  });

  it('leaves out the bundled program and the chosen one', async () => {
    vi.mocked(customFfmpegPath).mockReturnValue('/opt/real/chosen');
    there.set(join('/opt/tools', 'ffmpeg'), '/app/ffmpeg');
    there.set(join('/usr/bin', 'ffmpeg'), '/opt/real/chosen');
    there.set('/app/ffmpeg', '/app/ffmpeg');
    there.set('/opt/real/chosen', '/opt/real/chosen');

    expect(await detectFfmpegs()).toEqual({ detected: [] });
  });

  it('names the program of Windows and looks in its folders', async () => {
    setPlatform('win32');
    there.set(join('C:\\ffmpeg\\bin', 'ffmpeg.exe'), 'C:\\ffmpeg\\bin\\ffmpeg.exe');

    expect((await detectFfmpegs()).detected).toMatchObject([{ path: 'C:\\ffmpeg\\bin\\ffmpeg.exe' }]);
  });

  it('keeps a program that fails the probe, with its reason, and ignores what is no file', async () => {
    there.set(join('/opt/tools', 'ffmpeg'), '/opt/real/ffmpeg-old');
    there.set(join('/usr/bin', 'ffmpeg'), '/usr/real');
    vi.mocked(stat).mockImplementation(async (file) => ({ isFile: () => file !== '/usr/real' }) as Awaited<ReturnType<typeof stat>>);

    expect((await detectFfmpegs()).detected).toMatchObject([{ path: '/opt/real/ffmpeg-old', usable: false }]);
  });

  it('finds nothing when TUNELLE_FFMPEG_DETECT is none, whatever is installed', async () => {
    vi.stubEnv('TUNELLE_FFMPEG_DETECT', 'none');
    there.set(join('/usr/bin', 'ffmpeg'), '/usr/bin/ffmpeg');

    expect(await detectFfmpegs()).toEqual({ detected: [] });
    expect(probeFfmpeg).not.toHaveBeenCalled();
  });

  const hostAnswers = (error: Error | null, stdout: string) =>
    vi
      .mocked(execFile)
      .mockImplementation(((_command: string, _args: string[], _options: unknown, callback: (error: Error | null, stdout: string) => void) =>
        callback(error, stdout)) as unknown as typeof execFile);

  it('finds the programs of the host in a Flatpak, once each and without the chosen one', async () => {
    vi.mocked(isFlatpak).mockReturnValue(true);
    vi.mocked(customFfmpegPath).mockReturnValue('/opt/chosen/ffmpeg');
    hostAnswers(null, '/usr/bin/ffmpeg\n/usr/bin/ffmpeg\n/opt/chosen/ffmpeg\n');

    expect((await detectFfmpegs()).detected).toMatchObject([{ path: '/usr/bin/ffmpeg', added: ['aac'] }]);
    expect(probeFfmpeg).toHaveBeenCalledWith('/usr/bin/ffmpeg', true);
    expect(detectedFfmpeg(0)).toEqual({ path: '/usr/bin/ffmpeg', host: true });
    const [command, args] = vi.mocked(execFile).mock.calls[0];
    expect(command).toBe('flatpak-spawn');
    expect(args).toEqual(expect.arrayContaining(['--host', 'sh', '/usr/bin/ffmpeg', '/home/user/.local/bin/ffmpeg']));
  });

  it('does not search the host in a Flatpak without the permission, and gives the command that allows it', async () => {
    vi.mocked(isFlatpak).mockReturnValue(true);
    vi.mocked(canRunOnHost).mockResolvedValue(false);
    vi.stubEnv('FLATPAK_ID', 'org.example.App');

    expect(await detectFfmpegs()).toEqual({ detected: [], hostCommand: 'flatpak override --user --talk-name=org.freedesktop.Flatpak org.example.App' });
    expect(execFile).not.toHaveBeenCalled();
    expect(probeFfmpeg).not.toHaveBeenCalled();
  });

  it('finds nothing in a Flatpak when the search on the host fails', async () => {
    vi.mocked(isFlatpak).mockReturnValue(true);
    hostAnswers(new Error('timed out'), '');

    expect(await detectFfmpegs()).toEqual({ detected: [] });
  });
});
