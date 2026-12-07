import { beforeEach, describe, expect, it, vi } from 'vitest';
import { decodeWithFallback } from './decode-fallback';
import { decoders, type Decoder } from './ffmpeg-program';
import { recordFfmpegEvent } from '../services/ffmpeg/ffmpeg-state';
import { logError } from '../utils/log-error';
import { probeFfmpeg } from '../services/ffmpeg/ffmpeg-probe';

vi.mock('./ffmpeg-program', () => ({ decoders: vi.fn() }));
vi.mock('../services/ffmpeg/ffmpeg-state', () => ({ recordFfmpegEvent: vi.fn() }));
vi.mock('../utils/log-error', () => ({ logError: vi.fn() }));
vi.mock('../services/ffmpeg/ffmpeg-probe', () => ({ probeFfmpeg: vi.fn() }));

const custom: Decoder = { kind: 'custom', ffmpeg: '/c/ffmpeg', ffprobe: '/c/ffprobe', host: false };
const bundled: Decoder = { kind: 'bundled', ffmpeg: '/b/ffmpeg', ffprobe: '/b/ffprobe', host: false };
const subject = { codec: 'AAC', track: '/a.m4a' };

describe('decodeWithFallback', () => {
  beforeEach(() => {
    vi.mocked(decoders).mockReset();
    vi.mocked(recordFfmpegEvent).mockReset();
    vi.mocked(logError).mockReset();
    vi.mocked(probeFfmpeg)
      .mockReset()
      .mockResolvedValue({ usable: true, version: '7', demuxers: [], decoders: ['aac'] });
  });

  it('does not start a binary that can not play the codec, and records nothing of it', async () => {
    vi.mocked(decoders).mockResolvedValue([custom, bundled]);
    vi.mocked(probeFfmpeg).mockImplementation(async (ffmpeg) => ({
      usable: true,
      version: '7',
      demuxers: [],
      decoders: ffmpeg === custom.ffmpeg ? ['flac'] : ['aac'],
    }));
    const attempt = vi.fn().mockResolvedValue('exit 1');

    expect(await decodeWithFallback(subject, attempt, () => false)).toBe(false);
    expect(attempt.mock.calls.map(([decoder]) => decoder)).toEqual([bundled]);
    expect(recordFfmpegEvent).not.toHaveBeenCalled();
  });

  it('uses the first decoder and records nothing when it works', async () => {
    vi.mocked(decoders).mockResolvedValue([custom, bundled]);
    const attempt = vi.fn().mockResolvedValue(undefined);

    expect(await decodeWithFallback(subject, attempt, () => false)).toBe(true);
    expect(attempt).toHaveBeenCalledTimes(1);
    expect(attempt).toHaveBeenCalledWith(custom);
    expect(recordFfmpegEvent).not.toHaveBeenCalled();
  });

  it('starts no attempt for a request that was cancelled while the decoders were found', async () => {
    vi.mocked(decoders).mockResolvedValue([custom, bundled]);
    const attempt = vi.fn();

    expect(await decodeWithFallback(subject, attempt, () => true)).toBe(false);
    expect(attempt).not.toHaveBeenCalled();
  });

  it('takes the next decoder when the first fails and records the fallback of the custom one', async () => {
    vi.mocked(decoders).mockResolvedValue([custom, bundled]);
    const attempt = vi.fn().mockResolvedValueOnce('exit 1').mockResolvedValueOnce(undefined);

    expect(await decodeWithFallback(subject, attempt, () => false)).toBe(true);
    expect(attempt.mock.calls.map(([decoder]) => decoder)).toEqual([custom, bundled]);
    expect(recordFfmpegEvent).toHaveBeenCalledWith('fallback', 'AAC', '/a.m4a', 'exit 1');
  });

  it('fails after one attempt of each decoder and records the failure', async () => {
    vi.mocked(decoders).mockResolvedValue([custom, bundled]);
    const attempt = vi.fn().mockResolvedValue('damaged');

    expect(await decodeWithFallback(subject, attempt, () => false)).toBe(false);
    expect(attempt).toHaveBeenCalledTimes(2);
    expect(recordFfmpegEvent).toHaveBeenCalledWith('failed', 'AAC', '/a.m4a', 'damaged');
    expect(logError).toHaveBeenCalled();
  });

  it('records nothing of the bundled decoder alone', async () => {
    vi.mocked(decoders).mockResolvedValue([bundled]);

    expect(await decodeWithFallback(subject, vi.fn().mockResolvedValue('damaged'), () => false)).toBe(false);
    expect(recordFfmpegEvent).not.toHaveBeenCalled();
  });

  it('starts no fallback for a request that was cancelled', async () => {
    vi.mocked(decoders).mockResolvedValue([custom, bundled]);
    const attempt = vi.fn().mockResolvedValue('killed');

    expect(await decodeWithFallback(subject, attempt, () => attempt.mock.calls.length > 0)).toBe(false);
    expect(attempt).toHaveBeenCalledTimes(1);
    expect(recordFfmpegEvent).not.toHaveBeenCalled();
  });
});
