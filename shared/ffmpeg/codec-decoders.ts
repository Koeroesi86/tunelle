/** The ffmpeg decoders that play a codec of the library, any one of them will do. PCM codecs are left out: every ffmpeg with the pipeline's PCM muxers has them. See docs/app/custom-ffmpeg.md */
export const codecDecoders: Record<string, string[]> = {
  FLAC: ['flac'],
  VORBIS: ['vorbis'],
  ALAC: ['alac'],
  "MONKEY'S": ['ape'],
  WAVPACK: ['wavpack'],
  DSD: ['dsd_lsbf', 'dsd_msbf', 'dsd_lsbf_planar', 'dsd_msbf_planar'],
  DST: ['dst'],
  WMA: ['wmav1', 'wmav2', 'wmapro', 'wmalossless'],
  MP3: ['mp3float', 'mp3'],
  MP2: ['mp2float', 'mp2'],
  'AC-3': ['ac3', 'ac3_fixed'],
  'E-AC-3': ['eac3'],
  OPUS: ['opus', 'libopus'],
  SHORTEN: ['shorten'],
  AAC: ['aac', 'aac_fixed'],
  IMA4: ['adpcm_ima_qt'],
  'WMA-VOICE': ['wmavoice'],
  DTS: ['dca'],
  TRUEHD: ['truehd'],
  MLP: ['mlp'],
  'AMR-NB': ['amrnb'],
  'AMR-WB': ['amrwb'],
  TTA: ['tta'],
  TAK: ['tak'],
  MUSEPACK: ['mpc7', 'mpc8'],
  SPEEX: ['speex'],
};

/** The codecs that no decoder of the list plays, with the decoders that would; a codec that needs none is never in it */
export const missingDecoders = (available: string[]): Record<string, string[]> =>
  Object.fromEntries(Object.entries(codecDecoders).filter(([, names]) => !names.some((name) => available.includes(name))));
