import { describe, expect, it } from 'vitest';
import { isNewEnough, parseInputProtocols, parseNames, parseVersion } from './ffmpeg-parse';

const version = (program: string, libavcodec: string) =>
  `ffmpeg version ${program} Copyright (c) 2000-2026 the FFmpeg developers\nlibavutil      59. 8.100 / 59. 8.100\nlibavcodec     ${libavcodec} / ${libavcodec}\n`;

describe('parseVersion', () => {
  it('reads the program version and the libavcodec version', () => {
    expect(parseVersion(version('6.1.1-3ubuntu5', '60. 31.102'))).toEqual({ version: '6.1.1-3ubuntu5', libavcodec: { major: 60, minor: 31 } });
  });

  it('reads a nightly build by its library', () => {
    expect(parseVersion(version('N-117000-gabcdef', '62.  3.101'))).toEqual({ version: 'N-117000-gabcdef', libavcodec: { major: 62, minor: 3 } });
  });

  it('gives no version for a program that is not ffmpeg', () => {
    expect(parseVersion('usage: ls')).toEqual({ version: '', libavcodec: undefined });
  });
});

describe('isNewEnough', () => {
  it.each([
    [60, 31, true],
    [60, 30, false],
    [59, 99, false],
    [61, 0, true],
  ])('libavcodec %i.%i is %s', (major, minor, expected) => {
    expect(isNewEnough({ version: '', libavcodec: { major, minor } })).toBe(expected);
  });

  it('refuses a binary with no library version', () => {
    expect(isNewEnough({ version: '6.1', libavcodec: undefined })).toBe(false);
  });
});

describe('parseNames', () => {
  const decoders =
    'Decoders:\n V..... = Video\n A..... = Audio\n ------\n A....D flac                 FLAC (Free Lossless Audio Codec)\n A....D pcm_s16le            PCM signed 16-bit little-endian\n';

  it('lists the names under the line of dashes', () => {
    expect(parseNames(decoders)).toEqual(['flac', 'pcm_s16le']);
  });

  it('splits a demuxer that has several names', () => {
    expect(parseNames('File formats:\n D. = Demuxing supported\n --\n D  flac             raw FLAC\n D  mov,mp4,m4a,3gp  QuickTime / MOV\n')).toEqual([
      'flac',
      'mov',
      'mp4',
      'm4a',
      '3gp',
    ]);
  });
});

describe('parseInputProtocols', () => {
  it('lists the protocols under Input and not those of Output', () => {
    expect(parseInputProtocols('Supported file protocols:\nInput:\n  file\n  pipe\nOutput:\n  file\n  rtmp\n')).toEqual(['file', 'pipe']);
  });
});
