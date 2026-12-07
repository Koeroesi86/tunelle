import { beforeEach, describe, expect, it, vi } from 'vitest';
import { supportedFormats } from '../utils/is-supported';
import { decodersFor, extensionDemuxers } from './decoders-for-codec';
import { decoders, type Decoder } from './ffmpeg-program';
import { probeFfmpeg } from '../services/ffmpeg/ffmpeg-probe';

vi.mock('electron', () => ({ app: { getPath: () => '/temp', getAppPath: () => '/app/dist', isPackaged: false } }));
vi.mock('./ffmpeg-program', () => ({ decoders: vi.fn() }));
vi.mock('../services/ffmpeg/ffmpeg-probe', () => ({ probeFfmpeg: vi.fn() }));

const custom: Decoder = { kind: 'custom', ffmpeg: 'custom', ffprobe: 'ffprobe', host: false };
const bundled: Decoder = { kind: 'bundled', ffmpeg: 'bundled', ffprobe: 'ffprobe', host: false };

describe('decodersFor', () => {
  beforeEach(() => {
    vi.mocked(decoders).mockReset().mockResolvedValue([custom, bundled]);
    vi.mocked(probeFfmpeg)
      .mockReset()
      .mockImplementation(async (ffmpeg) => ({ usable: true, version: '7', demuxers: [], decoders: ffmpeg === 'custom' ? ['aac', 'flac'] : ['flac'] }));
  });

  it('keeps only the binaries that have a decoder of the codec', async () => {
    expect(await decodersFor('AAC')).toEqual([custom]);
    expect(await decodersFor('FLAC')).toEqual([custom, bundled]);
  });

  it('keeps all of them for an unknown codec or one with no named decoder', async () => {
    expect(await decodersFor(null)).toEqual([custom, bundled]);
    expect(await decodersFor('PCM')).toEqual([custom, bundled]);
  });

  it('keeps all of them when none has the decoder, so ffmpeg gives the error', async () => {
    expect(await decodersFor('TAK')).toEqual([custom, bundled]);
  });

  const demuxers = (custom: string[], bundled: string[]) =>
    vi
      .mocked(probeFfmpeg)
      .mockImplementation(async (ffmpeg) => ({ usable: true, version: '7', decoders: ['flac'], demuxers: ffmpeg === 'custom' ? custom : bundled }));

  it('keeps only the binaries that read the container of the file, whatever the case of its extension', async () => {
    demuxers(['flac'], ['flac', 'ogg']);

    expect(await decodersFor('FLAC', '/music/a.OGG')).toEqual([bundled]);
    expect(await decodersFor(null, '/music/a.ogg')).toEqual([bundled]);
    expect(await decodersFor('FLAC', '/music/a.flac')).toEqual([custom, bundled]);
  });

  it('filters nothing by the container when none reads it, or the file has no known extension', async () => {
    demuxers(['flac'], ['flac']);

    expect(await decodersFor('FLAC', '/music/a.ogg')).toEqual([custom, bundled]);
    expect(await decodersFor('FLAC', '/cache/a.src')).toEqual([custom, bundled]);
  });

  it('keeps the bundled one when its probe failed, as it is used without it', async () => {
    vi.mocked(probeFfmpeg).mockImplementation(async (ffmpeg) =>
      ffmpeg === 'custom'
        ? { usable: true, version: '7', decoders: ['aac'], demuxers: ['mov'] }
        : { usable: false, reason: 'timeout', decoders: [], demuxers: [] }
    );

    expect(await decodersFor('AAC')).toEqual([custom, bundled]);
    expect(await decodersFor(null, '/music/a.m4a')).toEqual([custom, bundled]);
    expect(await decodersFor('AAC', '/music/a.m4a')).toEqual([custom, bundled]);
  });

  it('names a demuxer for every format of the library', () => {
    expect(supportedFormats.filter((format) => !extensionDemuxers[format])).toEqual([]);
  });
});
