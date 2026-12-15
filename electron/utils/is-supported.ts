import path from 'path';

/** The formats the library scan keeps, each decoded by an ffmpeg before it is served. See docs/app/supported-formats.md */
export const supportedFormats = [
  'flac',
  'm4a',
  'm4b',
  'm4r',
  'aac',
  'mp3',
  'mp2',
  'm2a',
  'spx',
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
  '3gp',
];

/** Formats that the player reads when a decoder is there, and that the installers do not claim: the user associates them in the system. See docs/app/decoded-formats.md */
export const unassociatedFormats = ['ac3', 'eac3', 'dts', 'amr', 'tta', 'tak', 'mpc', '3gp'];

const isSupported = (filePath: string) => supportedFormats.includes(path.extname(filePath).replace('.', '').toLowerCase());

/** Codecs that no ffmpeg of the app decodes, though they sit in a container that it reads. See docs/app/decoded-formats.md */
const unsupportedCodecs = ['THEORA'];

/** Codecs that ffmpeg decodes before the track is served. See docs/app/decoder-proxy.md */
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
  'MLP',
  'AMR-NB',
  'AMR-WB',
  'TTA',
  'TAK',
  'MUSEPACK',
  'SPEEX',
];

/** Decoded codecs whose length in frames is exact before the decode, so the WAV is served while it is written. See docs/app/decoder-windowed.md */
const progressiveCodecs = ['MP3', 'OPUS', 'VORBIS', 'ALAC', 'FLAC', "MONKEY'S", 'WAVPACK', 'AIFF', 'AIFF-C', 'WAV', 'CAF', 'IEEE_FLOAT'];

export const isProgressiveCodec = (codec: string | null | undefined) => progressiveCodecs.includes(codec ?? '');

/** Lossy codecs of the windows, whose first frames after a seek differ from the whole decode, so a window starts a little before. See docs/app/decoder-lossy-windows.md */
const runUpCodecs = ['MP3', 'OPUS', 'VORBIS'];

export const isRunUpCodec = (codec: string | null | undefined) => runUpCodecs.includes(codec ?? '');

/** 1 bit audio, as it is (DSD) or compressed (DST) */
const dsdCodecs = ['DSD', 'DST'];

export const isDsdCodec = (codec: string | null | undefined) => dsdCodecs.includes(codec ?? '');

/** Lossy and float codecs, whose samples can go over full scale */
const floatCodecs = ['MP3', 'MP2', 'OPUS', 'VORBIS', 'AC-3', 'E-AC-3', 'WMA', 'WMA-VOICE', 'DTS', 'AMR-NB', 'AMR-WB', 'MUSEPACK', 'AAC', 'SPEEX', 'IEEE_FLOAT'];

export const isFloatCodec = (codec: string | null | undefined) => floatCodecs.includes(codec ?? '');

/** Codecs of files that hold either integer or float samples */
const mixedCodecs = ['WAVPACK', 'AIFF', 'AIFF-C', 'CAF'];

export const isMixedCodec = (codec: string | null | undefined) => mixedCodecs.includes(codec ?? '');

export const isDecodedCodec = (codec: string | null | undefined) => decodedCodecs.includes(codec ?? '');

/** `MATROSKA-<codec>` and `CAF-<codec>` are codecs in a container that are not one of the decoded ones, see `electron/library/reading/read-audio-format.ts` */
export const isSupportedCodec = (codec: string | null | undefined) => !unsupportedCodecs.includes(codec ?? '') && !/^(MATROSKA|CAF)-/.test(codec ?? '');

export default isSupported;
