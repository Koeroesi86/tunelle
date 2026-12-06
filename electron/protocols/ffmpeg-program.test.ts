import path from 'path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { probeFfmpeg } from '../services/ffmpeg/ffmpeg-probe';
import { readFfmpegState } from '../services/ffmpeg/ffmpeg-state';
import { memoryFs } from '../test-memory-fs';
import { decoderIdentity, decoders, type Decoder } from './ffmpeg-program';

vi.mock('fs/promises', async () => ({ ...memoryFs.promises }));
vi.mock('electron', () => ({ app: { getAppPath: () => '/app', isPackaged: false } }));
vi.mock('../services/ffmpeg/ffmpeg-probe', () => ({ probeFfmpeg: vi.fn(), siblingFfprobe: (file: string) => path.join(path.dirname(file), 'ffprobe') }));
vi.mock('../services/ffmpeg/ffmpeg-state', () => ({ readFfmpegState: vi.fn() }));

const usable = { usable: true, decoders: [], demuxers: [] };

describe('decoders', () => {
  beforeEach(() => {
    vi.mocked(probeFfmpeg).mockReset();
    vi.mocked(readFfmpegState).mockReturnValue({ path: undefined, host: false, records: [], useRuntime: true });
    vi.unstubAllEnvs();
    vi.stubEnv('FLATPAK_ID', '');
  });

  it('is the bundled ffmpeg and ffprobe when no path is set', async () => {
    const [only, ...rest] = await decoders();

    expect(rest).toEqual([]);
    expect(only.kind).toBe('bundled');
    expect(only.ffmpeg).toContain(path.join('.cache', 'ffmpeg'));
    expect(only.ffprobe).toContain('ffprobe');
  });

  it('puts the chosen binary and the ffprobe of its folder before the bundled one when it passes the probe', async () => {
    vi.mocked(readFfmpegState).mockReturnValue({ path: path.join('/u', 'ffmpeg'), host: false, records: [], useRuntime: true });
    vi.mocked(probeFfmpeg).mockResolvedValue(usable);

    expect(await decoders()).toEqual([
      { kind: 'custom', ffmpeg: path.join('/u', 'ffmpeg'), ffprobe: path.join('/u', 'ffprobe'), host: false },
      expect.objectContaining({ kind: 'bundled' }),
    ]);
  });

  it('does not use a chosen binary that fails the probe at all', async () => {
    vi.mocked(readFfmpegState).mockReturnValue({ path: path.join('/u', 'ffmpeg'), host: false, records: [], useRuntime: true });
    vi.mocked(probeFfmpeg).mockResolvedValue({ ...usable, usable: false, reason: 'tooOld' });

    expect((await decoders()).map(({ kind }) => kind)).toEqual(['bundled']);
  });

  it('puts the ffmpeg of the Flatpak runtime last, in a Flatpak when the switch is on and the probe passes', async () => {
    vi.stubEnv('FLATPAK_ID', 'org.example.App');
    vi.mocked(probeFfmpeg).mockResolvedValue(usable);

    expect(await decoders()).toEqual([
      expect.objectContaining({ kind: 'bundled' }),
      { kind: 'runtime', ffmpeg: '/usr/bin/ffmpeg', ffprobe: path.join('/usr/bin', 'ffprobe'), host: false },
    ]);
  });

  it('does not use the runtime outside a Flatpak, with the switch off, or when it fails the probe', async () => {
    vi.mocked(probeFfmpeg).mockResolvedValue(usable);
    expect((await decoders()).map(({ kind }) => kind)).toEqual(['bundled']);

    vi.stubEnv('FLATPAK_ID', 'org.example.App');
    vi.mocked(readFfmpegState).mockReturnValue({ path: undefined, host: false, records: [], useRuntime: false });
    expect((await decoders()).map(({ kind }) => kind)).toEqual(['bundled']);

    vi.mocked(readFfmpegState).mockReturnValue({ path: undefined, host: false, records: [], useRuntime: true });
    vi.mocked(probeFfmpeg).mockResolvedValue({ ...usable, usable: false, reason: 'lacksFeature' });
    expect((await decoders()).map(({ kind }) => kind)).toEqual(['bundled']);
  });

  it('orders the chosen binary, the bundled one and the runtime', async () => {
    vi.stubEnv('FLATPAK_ID', 'org.example.App');
    vi.mocked(readFfmpegState).mockReturnValue({ path: path.join('/u', 'ffmpeg'), host: false, records: [], useRuntime: true });
    vi.mocked(probeFfmpeg).mockResolvedValue(usable);

    expect((await decoders()).map(({ kind }) => kind)).toEqual(['custom', 'bundled', 'runtime']);
  });

  it('takes TUNELLE_FFMPEG only when no path is set', async () => {
    vi.stubEnv('TUNELLE_FFMPEG', path.join('/env', 'ffmpeg'));
    vi.mocked(probeFfmpeg).mockResolvedValue(usable);
    expect((await decoders())[0].ffmpeg).toBe(path.join('/env', 'ffmpeg'));

    vi.mocked(readFfmpegState).mockReturnValue({ path: path.join('/u', 'ffmpeg'), host: false, records: [], useRuntime: true });
    expect((await decoders())[0].ffmpeg).toBe(path.join('/u', 'ffmpeg'));
  });
});

describe('decoders of the host', () => {
  it('marks the binary of the user as a program of the host, and probes it there', async () => {
    vi.mocked(readFfmpegState).mockReturnValue({ path: '/home/u/bin/ffmpeg', host: true, records: [], useRuntime: true });
    vi.mocked(probeFfmpeg).mockResolvedValue(usable);

    const [custom] = await decoders();

    expect(custom).toEqual({ kind: 'custom', ffmpeg: '/home/u/bin/ffmpeg', ffprobe: path.join('/home/u/bin', 'ffprobe'), host: true });
    expect(probeFfmpeg).toHaveBeenCalledWith('/home/u/bin/ffmpeg', true);
  });
});

describe('decoderIdentity', () => {
  const custom: Decoder = { kind: 'custom', ffmpeg: path.join('/u', 'ffmpeg'), ffprobe: path.join('/u', 'ffprobe'), host: false };

  beforeEach(() => {
    memoryFs.reset();
    memoryFs.sync.mkdirSync('/u');
    memoryFs.sync.writeFileSync(custom.ffmpeg, 'one');
  });

  it('changes with the size of the binary', async () => {
    const before = await decoderIdentity(custom);
    memoryFs.sync.writeFileSync(custom.ffmpeg, 'another binary');

    expect(await decoderIdentity(custom)).not.toBe(before);
  });

  it('changes with the path and the kind', async () => {
    memoryFs.sync.writeFileSync(path.join('/u', 'other'), 'one');

    expect(await decoderIdentity({ ...custom, ffmpeg: path.join('/u', 'other') })).not.toBe(await decoderIdentity(custom));
    expect(await decoderIdentity({ ...custom, kind: 'runtime' })).not.toBe(await decoderIdentity(custom));
  });

  it('is the path alone for the bundled binary and one of the host, which are not stat', async () => {
    expect(await decoderIdentity({ ...custom, kind: 'bundled' })).toBe(`bundled\0${custom.ffmpeg}\0\0`);
    expect(await decoderIdentity({ ...custom, host: true })).toBe(`custom\0${custom.ffmpeg}\0\0`);
  });

  it('does not fail for a binary that is gone', async () => {
    expect(await decoderIdentity({ ...custom, ffmpeg: path.join('/u', 'gone') })).toBe(`custom\0${path.join('/u', 'gone')}\0\0`);
  });
});
