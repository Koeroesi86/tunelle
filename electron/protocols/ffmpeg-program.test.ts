import path from 'path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { probeFfmpeg } from '../services/ffmpeg/ffmpeg-probe';
import { readFfmpegState } from '../services/ffmpeg/ffmpeg-state';
import { decoders } from './ffmpeg-program';

vi.mock('electron', () => ({ app: { getAppPath: () => '/app', isPackaged: false } }));
vi.mock('../services/ffmpeg/ffmpeg-probe', () => ({ probeFfmpeg: vi.fn(), siblingFfprobe: (file: string) => path.join(path.dirname(file), 'ffprobe') }));
vi.mock('../services/ffmpeg/ffmpeg-state', () => ({ readFfmpegState: vi.fn() }));

const usable = { usable: true, decoders: [], demuxers: [] };

describe('decoders', () => {
  beforeEach(() => {
    vi.mocked(probeFfmpeg).mockReset();
    vi.mocked(readFfmpegState).mockReturnValue({ path: undefined, records: [] });
    vi.unstubAllEnvs();
  });

  it('is the bundled ffmpeg and ffprobe when no path is set', async () => {
    const [only, ...rest] = await decoders();

    expect(rest).toEqual([]);
    expect(only.kind).toBe('bundled');
    expect(only.ffmpeg).toContain(path.join('.cache', 'ffmpeg'));
    expect(only.ffprobe).toContain('ffprobe');
  });

  it('puts the chosen binary and the ffprobe of its folder before the bundled one when it passes the probe', async () => {
    vi.mocked(readFfmpegState).mockReturnValue({ path: path.join('/u', 'ffmpeg'), records: [] });
    vi.mocked(probeFfmpeg).mockResolvedValue(usable);

    expect(await decoders()).toEqual([
      { kind: 'custom', ffmpeg: path.join('/u', 'ffmpeg'), ffprobe: path.join('/u', 'ffprobe') },
      expect.objectContaining({ kind: 'bundled' }),
    ]);
  });

  it('does not use a chosen binary that fails the probe at all', async () => {
    vi.mocked(readFfmpegState).mockReturnValue({ path: path.join('/u', 'ffmpeg'), records: [] });
    vi.mocked(probeFfmpeg).mockResolvedValue({ ...usable, usable: false, reason: 'tooOld' });

    expect((await decoders()).map(({ kind }) => kind)).toEqual(['bundled']);
  });

  it('takes TUNELLE_FFMPEG only when no path is set', async () => {
    vi.stubEnv('TUNELLE_FFMPEG', path.join('/env', 'ffmpeg'));
    vi.mocked(probeFfmpeg).mockResolvedValue(usable);
    expect((await decoders())[0].ffmpeg).toBe(path.join('/env', 'ffmpeg'));

    vi.mocked(readFfmpegState).mockReturnValue({ path: path.join('/u', 'ffmpeg'), records: [] });
    expect((await decoders())[0].ffmpeg).toBe(path.join('/u', 'ffmpeg'));
  });
});
