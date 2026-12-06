import { beforeEach, describe, expect, it, vi } from 'vitest';
import { decoders } from '../../protocols/ffmpeg-program';
import { probeFfmpeg } from './ffmpeg-probe';
import { missingCodecDecoders } from './missing-decoders';

vi.mock('../../protocols/ffmpeg-program', () => ({ decoders: vi.fn() }));
vi.mock('./ffmpeg-probe', () => ({ probeFfmpeg: vi.fn() }));

const probeOf = (names: Record<string, string[]>) =>
  vi.mocked(probeFfmpeg).mockImplementation((ffmpeg) => Promise.resolve({ usable: true, decoders: names[ffmpeg] ?? [], demuxers: [] }));

describe('missingCodecDecoders', () => {
  beforeEach(() => {
    vi.mocked(decoders).mockResolvedValue([
      { kind: 'custom', ffmpeg: '/own/ffmpeg', ffprobe: '/own/ffprobe', host: false },
      { kind: 'bundled', ffmpeg: '/app/ffmpeg', ffprobe: '/app/ffprobe', host: false },
    ]);
  });

  it('names a codec that the bundled ffmpeg lacks until a chosen binary has it', async () => {
    probeOf({ '/app/ffmpeg': ['flac', 'mp3float'] });
    expect(await missingCodecDecoders()).toHaveProperty('AAC');

    probeOf({ '/app/ffmpeg': ['flac', 'mp3float'], '/own/ffmpeg': ['aac'] });
    expect(await missingCodecDecoders()).not.toHaveProperty('AAC');
  });

  it('does not name a codec that the bundled ffmpeg plays', async () => {
    probeOf({ '/app/ffmpeg': ['flac', 'mp3float'] });

    const missing = await missingCodecDecoders();

    expect(missing).not.toHaveProperty('FLAC');
    expect(missing).not.toHaveProperty('MP3');
  });
});
