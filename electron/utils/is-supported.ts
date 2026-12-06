import path from 'path';

/** The formats the library scan keeps: the ones Chromium decodes and the ones ffmpeg decodes before they are served. See docs/app/supported-formats.md */
export const supportedFormats = [
  'flac',
  'm4a',
  'm4b',
  'm4r',
  'aac',
  'mp3',
  'mp2',
  'oga',
  'ogg',
  'opus',
  'wav',
  'ape',
  'wv',
  'aif',
  'aiff',
  'aifc',
  'dsf',
  'dff',
  'wma',
  'asf',
  'mka',
  'weba',
  'w64',
  'caf',
  'ac3',
  'eac3',
  'dts',
  'amr',
  'tta',
  'tak',
  'mpc',
];

/** Formats that the player reads when a decoder is there, and that the installers do not claim: the user associates them in the system. See docs/app/decoded-formats.md */
export const unassociatedFormats = ['ac3', 'eac3', 'dts', 'amr', 'tta', 'tak', 'mpc'];

const isSupported = (filePath: string) => supportedFormats.includes(path.extname(filePath).replace('.', '').toLowerCase());

/** Codecs that sit in a container that plays, which Chromium does not decode. See docs/app/decoded-formats.md */
const unsupportedCodecs = ['SPEEX', 'THEORA'];

/** Codecs that Chromium does not decode and that ffmpeg decodes before the track is served. See docs/app/decoder-proxy.md */
const decodedCodecs = [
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
  'CAF',
  'IEEE_FLOAT',
  'ADPCM',
  'DVI_ADPCM',
  'ALAW',
  'MULAW',
  'MP3',
  'OPUS',
  'MP2',
  'AC-3',
  'E-AC-3',
  'SHORTEN',
  'AAC',
  'IMA4',
  'WMA-VOICE',
  'DTS',
  'TRUEHD',
  'AMR-NB',
  'AMR-WB',
  'TTA',
  'TAK',
  'MUSEPACK',
];

/** Decoded codecs whose length in frames is exact before the decode, so the WAV is served while it is written. See docs/app/decoder-windowed.md */
const progressiveCodecs = ['ALAC', 'FLAC', "MONKEY'S", 'WAVPACK', 'AIFF', 'AIFF-C', 'WAV', 'CAF', 'IEEE_FLOAT'];

export const isProgressiveCodec = (codec: string | null | undefined) => progressiveCodecs.includes(codec ?? '');

/** 1 bit audio, as it is (DSD) or compressed (DST) */
const dsdCodecs = ['DSD', 'DST'];

export const isDsdCodec = (codec: string | null | undefined) => dsdCodecs.includes(codec ?? '');

/** Lossy and float codecs, whose samples can go over full scale */
const floatCodecs = ['MP3', 'MP2', 'OPUS', 'VORBIS', 'AC-3', 'E-AC-3', 'WMA', 'WMA-VOICE', 'DTS', 'AMR-NB', 'AMR-WB', 'MUSEPACK', 'AAC', 'IEEE_FLOAT'];

export const isFloatCodec = (codec: string | null | undefined) => floatCodecs.includes(codec ?? '');

/** Codecs of files that hold either integer or float samples */
const mixedCodecs = ['WAVPACK', 'AIFF', 'AIFF-C', 'CAF'];

export const isMixedCodec = (codec: string | null | undefined) => mixedCodecs.includes(codec ?? '');

export const isDecodedCodec = (codec: string | null | undefined) => decodedCodecs.includes(codec ?? '');

/** `MATROSKA-<codec>` and `CAF-<codec>` are codecs in a container that are not one of the decoded ones, see `electron/library/reading/read-audio-format.ts` */
export const isSupportedCodec = (codec: string | null | undefined) => !unsupportedCodecs.includes(codec ?? '') && !/^(MATROSKA|CAF)-/.test(codec ?? '');

export default isSupported;
