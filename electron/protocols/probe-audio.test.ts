import { beforeEach, describe, expect, it, vi } from 'vitest';
import { execFile } from 'child_process';
import { probeAudio, probeFormat, probeTrack } from './probe-audio';
import { logError } from '../utils/log-error';
import { probeFfmpeg } from '../services/ffmpeg/ffmpeg-probe';
import { recordFfmpegEvent } from '../services/ffmpeg/ffmpeg-state';

vi.mock('child_process', () => ({ execFile: vi.fn() }));
vi.mock('electron', () => ({ app: { getPath: () => '/temp', getAppPath: () => '/app/dist', isPackaged: false } }));
vi.mock('../utils/log-error', () => ({ logError: vi.fn() }));
vi.mock('../services/ffmpeg/ffmpeg-probe', () => ({ probeFfmpeg: vi.fn(), siblingFfprobe: () => '/user/ffprobe' }));
vi.mock('../services/ffmpeg/ffmpeg-state', () => ({ readFfmpegState: () => ({ useRuntime: false }), recordFfmpegEvent: vi.fn() }));

const answer = (error: Error | null, stdout: string) =>
  vi
    .mocked(execFile)
    .mockImplementationOnce(((_program: string, _args: string[], _options: unknown, callback: (error: Error | null, stdout: string) => void) =>
      callback(error, stdout)) as unknown as typeof execFile);

const stream = (overrides: object = {}, container = 'mov,mp4,m4a') =>
  JSON.stringify({
    streams: [{ codec_name: 'alac', sample_rate: '44100', channels: 2, time_base: '1/44100', duration_ts: 441000, ...overrides }],
    format: { format_name: container },
  });

describe('probeAudio', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv('FLATPAK_ID', '');
    vi.stubEnv('TUNELLE_FFMPEG', '');
    vi.mocked(probeFfmpeg).mockImplementation(async (ffmpeg) => ({
      usable: true,
      version: '7',
      demuxers: [],
      decoders: ffmpeg === '/user/ffmpeg' ? ['flac'] : ['alac'],
    }));
  });

  it('does not start the ffprobe of a binary that can not play the codec of the track', async () => {
    vi.stubEnv('TUNELLE_FFMPEG', '/user/ffmpeg');
    answer(null, stream());

    await expect(probeAudio('/music/a.m4a', 'ALAC')).resolves.toMatchObject({ probedBy: 'bundled' });
    expect(vi.mocked(execFile).mock.calls.map(([program]) => program)).not.toContain('/user/ffprobe');
    expect(recordFfmpegEvent).not.toHaveBeenCalled();
  });

  it('names the decoder whose ffprobe answered after another one gave no answer', async () => {
    vi.stubEnv('TUNELLE_FFMPEG', '/user/ffmpeg');
    answer(new Error('crashed'), '');
    answer(null, stream());

    await expect(probeAudio('/music/a.m4a', null)).resolves.toMatchObject({ probedBy: 'bundled' });
    expect(vi.mocked(execFile).mock.calls[0][0]).toBe('/user/ffprobe');
  });

  it('returns the channels, the rate and the frames of a stream whose time base is one frame', async () => {
    answer(null, stream());
    await expect(probeAudio('/music/a.m4a', null)).resolves.toEqual({ probedBy: 'bundled', channels: 2, sampleRate: 44100, frames: 441000 });
    expect(vi.mocked(execFile).mock.calls[0][0]).toMatch(/ffprobe(\.exe)?$/);
  });

  it.each([
    ['a time base that is not one frame', stream({ time_base: '1/1000' })],
    ['no frames', stream({ duration_ts: 0 })],
    ['ALAC in CAF, whose length is more than the decode gives', stream({}, 'caf')],
    ['a stream without a length', stream({ duration_ts: undefined })],
  ])('returns false for %s', async (_name, stdout) => {
    answer(null, stdout);
    await expect(probeAudio('/music/a.m4a', null)).resolves.toBe(false);
  });

  it.each([
    ['an answer that is not JSON', 'nope'],
    ['no channels', stream({ channels: 0 })],
    ['a rate of 0', stream({ sample_rate: '0' })],
    ['an answer without a stream', JSON.stringify({ streams: [] })],
  ])('returns undefined for %s', async (_name, stdout) => {
    answer(null, stdout);
    await expect(probeAudio('/music/a.m4a', null)).resolves.toBeUndefined();
  });

  it('takes the pre-skip of Opus off the frames, as the decode drops it', async () => {
    answer(null, stream({ codec_name: 'opus', sample_rate: '48000', time_base: '1/48000', duration_ts: 14400312, initial_padding: 312 }, 'ogg'));

    await expect(probeAudio('/music/a.opus', null)).resolves.toMatchObject({ sampleRate: 48000, frames: 14400000 });
  });

  it('returns the frames of an MP3 with a gapless header, from the ticks of its time base', async () => {
    answer(null, stream({ codec_name: 'mp3', time_base: '1/14112000', duration_ts: 4233600000, start_pts: 353600 }, 'mp3'));

    await expect(probeAudio('/music/a.mp3', null)).resolves.toMatchObject({ frames: 13230000 });
  });

  it.each([
    ['no gapless header (the first timestamp is 0)', { start_pts: 0 }],
    ['a length that is not whole frames', { duration_ts: 4234198584 }],
    ['a time base that is not the one of the demuxer', { time_base: '1/44100' }],
  ])('returns false for an MP3 with %s', async (_name, overrides) => {
    answer(null, stream({ codec_name: 'mp3', time_base: '1/14112000', duration_ts: 4233600000, start_pts: 353600, ...overrides }, 'mp3'));

    await expect(probeAudio('/music/a.mp3', null)).resolves.toBe(false);
  });

  it('returns the length of PCM in CAF', async () => {
    answer(null, stream({ codec_name: 'pcm_s16be' }, 'caf'));

    await expect(probeAudio('/music/a.caf', null)).resolves.toMatchObject({ frames: 441000 });
  });

  it('logs and returns undefined when ffprobe fails', async () => {
    const error = new Error('gone');
    answer(error, '');
    await expect(probeAudio('/music/a.m4a', null)).resolves.toBeUndefined();
    expect(logError).toHaveBeenCalledWith(error);
  });
});

const probed = (found: object, container: string) => JSON.stringify({ streams: [found], format: { format_name: container } });

describe('probeFormat', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv('FLATPAK_ID', '');
  });

  it.each([
    ['alac', 'mov,mp4,m4a', 's32p', 0, '24', { codec: 'ALAC', bitDepth: 24, float: false }],
    ['aac', 'mov,mp4,m4a', 'fltp', 0, undefined, { codec: 'AAC', bitDepth: null, float: true }],
    ['pcm_s24be', 'aiff', 's32', 24, 'N/A', { codec: 'AIFF', bitDepth: 24, float: false }],
    ['pcm_s16be', 'caf', 's16', 16, 'N/A', { codec: 'CAF', bitDepth: 16, float: false }],
    ['pcm_s24le', 'w64', 's32', 24, 'N/A', { codec: 'WAV', bitDepth: 24, float: false }],
    ['pcm_f64le', 'wav', 'dbl', 64, 'N/A', { codec: 'IEEE_FLOAT', bitDepth: 64, float: true }],
    ['pcm_alaw', 'wav', 's16', 8, 'N/A', { codec: 'ALAW', bitDepth: 8, float: false }],
    ['wavpack', 'wv', 'fltp', 0, '8', { codec: 'DSD', bitDepth: 1, float: true }],
    ['wavpack', 'wv', 'fltp', 0, '32', { codec: 'WAVPACK', bitDepth: 32, float: true }],
    ['dsd_lsbf_planar', 'dsf', 'fltp', 8, 'N/A', { codec: 'DSD', bitDepth: 8, float: true }],
    ['ape', 'ape', 's32p', 0, '24', { codec: "MONKEY'S", bitDepth: 24, float: false }],
    ['wmav2', 'asf', 'fltp', 0, undefined, { codec: 'WMA', bitDepth: null, float: true }],
  ])('names %s in %s as the library does', async (codec, container, sampleFormat, stored, raw, expected) => {
    answer(null, probed({ codec_name: codec, sample_fmt: sampleFormat, bits_per_sample: stored, bits_per_raw_sample: raw }, container));

    await expect(probeFormat('/temp/a.src', null)).resolves.toEqual(expected);
  });

  it('returns undefined for a file that ffprobe can not read', async () => {
    answer(new Error('unknown'), '');

    await expect(probeFormat('/temp/a.src', null)).resolves.toBeUndefined();
  });
});

describe('probeTrack', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv('FLATPAK_ID', '');
  });

  it.each([
    ['ac3', 'AC-3'],
    ['eac3', 'E-AC-3'],
  ])('gives the codec, the rate, the bit rate and the length of a raw %s file', async (codec, name) => {
    answer(null, JSON.stringify({ streams: [{ codec_name: codec, sample_rate: '48000', bit_rate: '192000' }], format: { duration: '1.024000' } }));

    await expect(probeTrack('/music/a.ac3')).resolves.toEqual({
      codec: name,
      sampleRate: 48000,
      bitrate: 192000,
      bitsPerSample: undefined,
      duration: 1.024,
      tags: {},
    });
  });

  it('gives the depth and the tags, with their names in lower case', async () => {
    answer(
      null,
      JSON.stringify({
        streams: [{ codec_name: 'tta', sample_rate: '44100', bits_per_raw_sample: '16' }],
        format: { duration: '1.0', tags: { TITLE: 'Tone', album_artist: 'Gen' } },
      })
    );

    await expect(probeTrack('/music/a.tta')).resolves.toEqual({
      codec: 'TTA',
      sampleRate: 44100,
      bitrate: undefined,
      bitsPerSample: 16,
      duration: 1,
      tags: { title: 'Tone', album_artist: 'Gen' },
    });
  });

  it('leaves out a bit rate and a length that ffprobe does not give', async () => {
    answer(null, JSON.stringify({ streams: [{ codec_name: 'ac3', sample_rate: '48000', bit_rate: 'N/A' }], format: { duration: 'N/A' } }));

    await expect(probeTrack('/music/a.ac3')).resolves.toMatchObject({ bitrate: undefined, duration: undefined });
  });

  it('gives nothing for a video with no sound, which is no failure of a decoder', async () => {
    answer(null, JSON.stringify({ streams: [], format: { duration: '1.000000' } }));

    await expect(probeTrack('/music/clip.3gp')).resolves.toBeUndefined();
    expect(logError).not.toHaveBeenCalled();
  });

  it('returns undefined for a file that ffprobe can not read', async () => {
    answer(new Error('Invalid data'), '');

    await expect(probeTrack('/music/a.ac3')).resolves.toBeUndefined();
  });
});
