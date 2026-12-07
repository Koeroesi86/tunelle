import { describe, expect, it } from 'vitest';
import readAudioFormat from './read-audio-format';

describe('readAudioFormat', () => {
  it('reads a lossless file with its depth and rate', () => {
    expect(readAudioFormat({ codec: 'FLAC', container: 'FLAC', lossless: true, bitsPerSample: 24, sampleRate: 96000, bitrate: 2800000.4 })).toEqual({
      codec: 'FLAC',
      bitDepth: 24,
      sampleRate: 96000,
      bitrate: 2800000,
      vbr: null,
      lossless: 1,
    });
  });

  it.each([
    ['CBR', 0],
    ['ABR', 0],
    ['VBR', 1],
    ['V0', 1],
  ])('reads a %s MP3 as vbr %s and names it by its common name', (codecProfile, vbr) => {
    expect(readAudioFormat({ codec: 'MPEG 1 Layer 3', container: 'MPEG', lossless: false, bitrate: 320000, codecProfile })).toMatchObject({
      codec: 'MP3',
      vbr,
      lossless: 0,
    });
  });

  it.each([
    [{ codec: 'Windows Media Audio V8', container: 'ASF/audio' }, 'WMA', undefined],
    [{ codec: 'Windows Media Audio 10 Professional', container: 'ASF/audio' }, 'WMA', undefined],
    [{ codec: 'Windows Media Audio 9 Lossless', container: 'ASF/audio' }, 'WMA', 1],
    [{ codec: 'Windows Media Audio 9 Voice', container: 'ASF/audio' }, 'WMA-VOICE', undefined],
  ])('names %o %s', (format, codec, lossless) => {
    expect(readAudioFormat(format)).toMatchObject({ codec, lossless: lossless ?? null });
  });

  it.each([
    [{ codec: 'FLAC', container: 'EBML/matroska' }, 'FLAC'],
    [{ codec: 'OPUS', container: 'EBML/webm' }, 'OPUS'],
    [{ codec: 'VORBIS', container: 'EBML/matroska' }, 'VORBIS'],
    [{ codec: 'AAC', container: 'EBML/matroska' }, 'AAC'],
    [{ codec: 'AAC', container: 'EBML/webm' }, 'AAC'],
    [{ codec: 'MPEG/L3', container: 'EBML/matroska' }, 'MP3'],
    [{ codec: 'MPEG/L2', container: 'EBML/webm' }, 'MP2'],
    [{ codec: 'AC3', container: 'EBML/matroska' }, 'AC-3'],
    [{ codec: 'EAC3', container: 'EBML/matroska' }, 'E-AC-3'],
    [{ codec: 'PCM/INT/LIT', container: 'EBML/matroska' }, 'WAV'],
    [{ codec: 'PCM/INT/BIG', container: 'EBML/matroska' }, 'WAV'],
    [{ codec: 'PCM/FLOAT/IEEE', container: 'EBML/matroska' }, 'IEEE_FLOAT'],
    [{ codec: 'DTS', container: 'EBML/matroska' }, 'DTS'],
    [{ codec: 'TRUEHD', container: 'EBML/matroska' }, 'TRUEHD'],
    [{ codec: 'MLP', container: 'EBML/matroska' }, 'MLP'],
    [{ codec: 'REAL/COOK', container: 'EBML/matroska' }, 'MATROSKA-REAL/COOK'],
  ])('names %o %s, only AAC, FLAC, Opus, Vorbis, MP3, MP2, AC-3, E-AC-3 and PCM being decoded from Matroska and WebM', (format, codec) => {
    expect(readAudioFormat(format)).toMatchObject({ codec });
  });

  it.each([
    [{ codec: 'PCM', container: 'CAF' }, 'CAF'],
    [{ codec: 'ALAC', container: 'CAF' }, 'ALAC'],
    [{ codec: 'ITU-T G.711 A-law', container: 'CAF' }, 'ALAW'],
    [{ codec: 'ITU-T G.711 mu-law', container: 'CAF' }, 'MULAW'],
    [{ codec: 'AAC', container: 'CAF' }, 'AAC'],
    [{ codec: 'IMA4 ADPCM', container: 'CAF' }, 'IMA4'],
    [{ codec: 'MPEG-1 Layer II', container: 'CAF' }, 'MP2'],
    [{ codec: 'MPEG-1 Layer III', container: 'CAF' }, 'MP3'],
    [{ codec: 'MPEG-1 Layer I', container: 'CAF' }, 'CAF-MPEG-1 LAYER I'],
  ])('names %o %s, only PCM, AAC, IMA4, MP2, MP3, ALAC, A-law and µ-law being decoded from CAF', (format, codec) => {
    expect(readAudioFormat(format)).toMatchObject({ codec });
  });

  it.each([
    [{ codec: 'PCM', container: 'WAVE' }, 'WAV'],
    [{ codec: 'DVM', container: 'WAVE' }, 'AC-3'],
    [{ codec: 'PCM', container: 'AIFF' }, 'AIFF'],
    [{ codec: 'PCM (byte swapped)', container: 'AIFF-C' }, 'AIFF-C'],
    [{ codec: 'AAC LC', container: 'M4A' }, 'AAC'],
    [{ codec: 'MPEG-4/AAC', container: 'M4A/isom/iso2' }, 'AAC'],
    [{ codec: '<ec-3>', container: 'isom/dby1/iso2/mp41' }, 'E-AC-3'],
    [{ codec: 'ALAC', container: 'M4A/isom' }, 'ALAC'],
    [{ codec: "Monkey's Audio", container: "Monkey's Audio" }, "MONKEY'S"],
    [{ codec: 'Vorbis I', container: 'Ogg' }, 'VORBIS'],
    [{ container: 'Matroska' }, 'MATROSKA'],
    [{ container: 'DSF' }, 'DSD'],
    [{ codec: 'DSD (DSD uncompressed)', container: 'DSDIFF/DSD' }, 'DSD'],
    [{ container: 'DSDIFF/DSD' }, 'DSD'],
    [{ codec: 'DST (DST compressed)', container: 'DSDIFF/DSD' }, 'DST'],
    [{ codec: 'DSD', container: 'WavPack' }, 'DSD'],
    [{ codec: 'PCM', container: 'WavPack' }, 'WAVPACK'],
  ])('names %o as %s', (format, codec) => {
    expect(readAudioFormat(format).codec).toBe(codec);
  });

  it('shows DSD as lossless with its 1 bit and its rate, which DSF does not say', () => {
    expect(readAudioFormat({ container: 'DSF', bitsPerSample: 1, sampleRate: 2822400, bitrate: 5644800 })).toMatchObject({
      codec: 'DSD',
      bitDepth: 1,
      sampleRate: 2822400,
      lossless: 1,
    });
  });

  it('shows DSD in WavPack with its 1 bit, though WavPack counts the 8 bits of a byte', () => {
    expect(readAudioFormat({ codec: 'DSD', container: 'WavPack', bitsPerSample: 8, sampleRate: 2822400, lossless: true })).toMatchObject({
      codec: 'DSD',
      bitDepth: 1,
      sampleRate: 2822400,
      lossless: 1,
    });
  });

  it('shows DST as lossless with its 1 bit, which music-metadata does not say', () => {
    expect(readAudioFormat({ codec: 'DST (DST Encoded)', container: 'DSDIFF/DSD', sampleRate: 2822400 })).toMatchObject({
      codec: 'DST',
      bitDepth: 1,
      sampleRate: 2822400,
      lossless: 1,
    });
  });

  it('leaves out what the file does not tell', () => {
    expect(readAudioFormat({})).toEqual({ codec: null, bitDepth: null, sampleRate: null, bitrate: null, vbr: null, lossless: null });
  });
});
