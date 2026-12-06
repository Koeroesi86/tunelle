import { beforeEach, describe, expect, it, vi } from 'vitest';
import { customFfmpegPath } from '../../protocols/ffmpeg-program';
import { probeFfmpeg } from './ffmpeg-probe';
import { readFfmpegState } from './ffmpeg-state';
import { ffmpegStatus } from './ffmpeg-status';
import { runtimeFfmpeg } from './flatpak-runtime';

vi.mock('../../protocols/ffmpeg-program', () => ({
  customFfmpegPath: vi.fn(),
  customOnHost: () => false,
  bundledDecoder: () => ({ ffmpeg: '/bundled/ffmpeg' }),
}));
vi.mock('./ffmpeg-probe', () => ({ probeFfmpeg: vi.fn() }));
vi.mock('./ffmpeg-state', () => ({ readFfmpegState: vi.fn() }));
vi.mock('./flatpak-runtime', () => ({ runtimeFfmpeg: vi.fn() }));

const record = { codec: 'AAC', kind: 'failed' as const, count: 1, tracks: ['/a.m4a'] };

describe('ffmpegStatus', () => {
  beforeEach(() => {
    vi.mocked(readFfmpegState).mockReturnValue({ path: undefined, host: false, records: [record], useRuntime: true });
    vi.mocked(runtimeFfmpeg).mockReturnValue(undefined);
  });

  it.each([true, false])('says whether this is the Store build (%s), where the page offers no download', async (store) => {
    vi.mocked(customFfmpegPath).mockReturnValue(undefined);
    vi.stubGlobal('process', Object.assign(Object.create(process), { windowsStore: store }));

    expect(await ffmpegStatus()).toEqual(expect.objectContaining({ store }));
    vi.unstubAllGlobals();
  });

  it('has no path while the bundled ffmpeg is used', async () => {
    vi.mocked(customFfmpegPath).mockReturnValue(undefined);

    expect(await ffmpegStatus()).toEqual({ usable: true, added: [], records: [record], fromEnvironment: false, store: false });
  });

  it('shows what the Flatpak runtime adds, and does not probe it while the switch is off', async () => {
    vi.mocked(customFfmpegPath).mockReturnValue(undefined);
    vi.mocked(runtimeFfmpeg).mockReturnValue('/usr/bin/ffmpeg');
    vi.mocked(probeFfmpeg).mockImplementation(async (file) => ({
      usable: true,
      version: '7.1',
      decoders: file === '/usr/bin/ffmpeg' ? ['flac', 'aac'] : ['flac'],
      demuxers: [],
    }));

    expect((await ffmpegStatus()).runtime).toEqual({ enabled: true, version: '7.1', usable: true, reason: undefined, added: ['aac'] });

    vi.mocked(probeFfmpeg).mockClear();
    vi.mocked(readFfmpegState).mockReturnValue({ path: undefined, host: false, records: [], useRuntime: false });

    expect((await ffmpegStatus()).runtime).toEqual({ enabled: false, usable: false, added: [] });
    expect(probeFfmpeg).not.toHaveBeenCalled();
  });

  it('shows the decoders that the chosen binary adds to the bundled one', async () => {
    vi.mocked(readFfmpegState).mockReturnValue({ path: '/u/ffmpeg', host: false, records: [], useRuntime: true });
    vi.mocked(customFfmpegPath).mockReturnValue('/u/ffmpeg');
    vi.mocked(probeFfmpeg).mockImplementation(async (file) => ({
      usable: true,
      version: '7.0',
      decoders: file === '/u/ffmpeg' ? ['flac', 'aac'] : ['flac'],
      demuxers: [],
    }));

    expect(await ffmpegStatus()).toEqual(expect.objectContaining({ path: '/u/ffmpeg', version: '7.0', usable: true, added: ['aac'], fromEnvironment: false }));
  });

  it('says why a binary is not used, and that the path is from the environment', async () => {
    vi.mocked(customFfmpegPath).mockReturnValue('/env/ffmpeg');
    vi.mocked(probeFfmpeg).mockResolvedValue({ usable: false, reason: 'tooOld', detail: '5.1', decoders: [], demuxers: [] });

    expect(await ffmpegStatus()).toEqual(expect.objectContaining({ usable: false, reason: 'tooOld', detail: '5.1', fromEnvironment: true, added: [] }));
  });
});
