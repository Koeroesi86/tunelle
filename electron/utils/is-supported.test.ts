import { describe, expect, it } from 'vitest';
import isSupported, { isChromiumCodec, isDecodedCodec, isDsdCodec, isFloatCodec, isProgressiveCodec, isSupportedCodec } from './is-supported';

describe('isSupported', () => {
  it.each([
    'a.flac',
    'a.mp3',
    'a.mp2',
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
    'C:/Music/b.flac',
  ])('accepts %s', (name) => {
    expect(isSupported(name)).toBe(true);
  });

  it.each(['a.wmv', 'a.m2a', 'a.m4p', 'a.mp4', 'a.m4v', 'a.3gp', 'a.ogv', 'a.ogx', 'a.shn', 'a.txt', 'a'])(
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
    null,
    undefined,
  ])('accepts %s', (codec) => {
    expect(isSupportedCodec(codec)).toBe(true);
  });

  it.each(['MATROSKA-AAC', 'CAF-AAC', 'SPEEX', 'THEORA', 'WMA-VOICE'])('rejects %s, which ffmpeg does not decode here', (codec) => {
    expect(isSupportedCodec(codec)).toBe(false);
  });
});

describe('isChromiumCodec', () => {
  it('names the decoded codecs that Chromium plays too, which the file falls back to', () => {
    expect(['MP3', 'FLAC', 'AC-3', null, undefined].map(isChromiumCodec)).toEqual([true, false, false, false, false]);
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
      ].map(isDecodedCodec)
    ).toEqual(Array(23).fill(true));
    expect(['SPEEX', null, undefined].map(isDecodedCodec)).toEqual([false, false, false]);
  });

  it('decodes AAC to floats, as it is lossy', () => {
    expect([isFloatCodec('AAC'), isProgressiveCodec('AAC')]).toEqual([true, false]);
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
