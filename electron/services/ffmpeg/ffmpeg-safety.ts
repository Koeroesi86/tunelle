/**
 * The demuxers that a file or a stream of the app may use. A binary of the user has more of them, and a crafted playlist or HLS file could make it open a URL or another file.
 * See docs/app/custom-ffmpeg.md
 */
const allowedDemuxers = [
  'mov',
  'mp4',
  'm4a',
  '3gp',
  '3g2',
  'mj2',
  'flac',
  'ogg',
  'matroska',
  'webm',
  'wav',
  'w64',
  'caf',
  'mp3',
  'ape',
  'wv',
  'aiff',
  'iff',
  'dsf',
  'dsdiff',
  'tta',
  'tak',
  'mpc',
  'mpc8',
  'asf',
  'shn',
  'aac',
  'ac3',
  'eac3',
  'dts',
  'amr',
];

/** The options before `-i`: only the `file` and `pipe` protocols, and only the demuxers of the app (or the one that is named) */
export const inputSafety = (demuxers: string = allowedDemuxers.join(',')) => ['-protocol_whitelist', 'file,pipe', '-format_whitelist', demuxers];
