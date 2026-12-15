import { describe, expect, it } from 'vitest';
import isSupported, { isDecodedCodec, isDsdCodec, isFloatCodec, isProgressiveCodec, isRunUpCodec, isSupportedCodec } from './is-supported';

describe('isSupported', () => {
  it.each([
    'a.flac',
    'a.mp3',
    'a.mp2',
    'a.m2a',
    'a.spx',
    'a.m4a',
    'a.ogg',
    'a.opus',
    'a.wav',
    'a.aac',
    'a.ape',
    'a.wv',
    'a.aiff',
    'a.aif',
    'a.aifc',
    'a.dsf',
    'a.dff',
    'a.wma',
    'a.asf',
    'a.mka',
    'a.weba',
    'a.w64',
    'a.caf',
    'a.ac3',
    'a.eac3',
    'a.3gp',
    'C:/Music/b.flac',
  ])('accepts %s', (name) => {
    expect(isSupported(name)).toBe(true);
  });

  it.each(['a.wmv', 'a.wvp', 'a.m4p', 'a.mp4', 'a.m4v', 'a.3g2', 'a.ogv', 'a.ogx', 'a.shn', 'a.txt', 'a'])(
    'rejects %s, which the player cannot play',
    (name) => {
      expect(isSupported(name)).toBe(false);
    }
  );
});

describe('isSupportedCodec', () => {
  it.each([
    'FLAC',
    'MP3',
    'MPEG-4/AAC',
    'AAC',
    'VORBIS',
    'OPUS',
    'WAV',
    'ALAC',
    "MONKEY'S",
    'WAVPACK',
    'AIFF',
    'AIFF-C',
    'DSD',
    'DST',
    'WMA',
    'MP2',
    'SPEEX',
    null,
    undefined,
  ])('accepts %s', (codec) => {
    expect(isSupportedCodec(codec)).toBe(true);
  });

  it.each(['MATROSKA-MLP', 'CAF-MPEG-1 LAYER I', 'THEORA'])('rejects %s, which ffmpeg does not decode here', (codec) => {
    expect(isSupportedCodec(codec)).toBe(false);
  });
});

describe('isDecodedCodec', () => {
  it('names the codecs that ffmpeg decodes before they are served', () => {
    expect(
      [
        'FLAC',
        'VORBIS',
        'ALAC',
        "MONKEY'S",
        'WAVPACK',
        'AIFF',
        'AIFF-C',
        'DSD',
        'DST',
        'WMA',
        'WAV',
        'IEEE_FLOAT',
        'ADPCM',
        'DVI_ADPCM',
        'ALAW',
        'MULAW',
        'MP3',
        'OPUS',
        'MP2',
        'AC-3',
        'CAF',
        'SHORTEN',
        'AAC',
        'IMA4',
        'E-AC-3',
        'WMA-VOICE',
        'DTS',
        'TRUEHD',
        'MLP',
        'AMR-NB',
        'AMR-WB',
        'TTA',
        'TAK',
        'MUSEPACK',
        'SPEEX',
      ].map(isDecodedCodec)
    ).toEqual(Array(35).fill(true));
    expect(['THEORA', null, undefined].map(isDecodedCodec)).toEqual([false, false, false]);
  });

  it('decodes MP3, Opus and Vorbis in windows with a run-up, and AC-3, WMA and AAC whole', () => {
    expect(['MP3', 'OPUS', 'VORBIS'].map((codec) => [isProgressiveCodec(codec), isRunUpCodec(codec)])).toEqual(Array(3).fill([true, true]));
    expect(['AC-3', 'WMA', 'AAC', 'FLAC'].map((codec) => [isProgressiveCodec(codec) && isRunUpCodec(codec)])).toEqual(Array(4).fill([false]));
  });

  it('decodes AAC to floats, as it is lossy', () => {
    expect([isFloatCodec('AAC'), isProgressiveCodec('AAC')]).toEqual([true, false]);
  });
});

describe('DTS, TrueHD and AMR', () => {
  it('decodes DTS and AMR to floats and TrueHD and MLP to integers, none while it is decoded', () => {
    expect(['DTS', 'AMR-NB', 'AMR-WB', 'TRUEHD', 'MLP'].map((codec) => [isFloatCodec(codec), isProgressiveCodec(codec)])).toEqual([
      [true, false],
      [true, false],
      [true, false],
      [false, false],
      [false, false],
    ]);
  });
});

describe('WMA-VOICE', () => {
  it('is decoded to floats and not served while it is decoded', () => {
    expect([isFloatCodec('WMA-VOICE'), isProgressiveCodec('WMA-VOICE'), isSupportedCodec('WMA-VOICE')]).toEqual([true, false, true]);
  });
});

describe('SHORTEN', () => {
  // ffprobe gives no length of it, so it is decoded whole, and to integers
  it('is neither served while it is decoded nor decoded to floats', () => {
    expect([isProgressiveCodec('SHORTEN'), isFloatCodec('SHORTEN')]).toEqual([false, false]);
  });
});

describe('isDsdCodec', () => {
  it('names the codecs of 1 bit audio', () => {
    expect(['DSD', 'DST', 'FLAC', null, undefined].map(isDsdCodec)).toEqual([true, true, false, false, false]);
  });
});
