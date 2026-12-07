import type { IFormat } from 'music-metadata';
import type { AudioFormat } from '@shared/types/library';
import { isDsdCodec } from '../../utils/is-supported';

export type ReadFormat = Partial<Pick<IFormat, 'codec' | 'container' | 'codecProfile' | 'lossless' | 'bitsPerSample' | 'sampleRate' | 'bitrate'>>;

/** Names of `music-metadata` that the library knows by another one: `MPEG-4/AAC` is what it says of every `mp4a` track, see docs/app/decoder-formats.md */
const containerCodecs: Record<string, string> = { WAVE: 'WAV', 'MPEG-4/AAC': 'AAC' };

const matroskaCodecs = ['AAC', 'FLAC', 'OPUS', 'VORBIS'];

/** The codec IDs of Matroska (`A_MPEG/L3`, without the `A_`) that the library names as it does the same codec in its own file */
const matroskaAliases: Record<string, string | undefined> = {
  'MPEG/L3': 'MP3',
  'MPEG/L2': 'MP2',
  AC3: 'AC-3',
  EAC3: 'E-AC-3',
  DTS: 'DTS',
  TRUEHD: 'TRUEHD',
  MLP: 'MLP',
  'PCM/INT/LIT': 'WAV',
  'PCM/INT/BIG': 'WAV',
  'PCM/FLOAT/IEEE': 'IEEE_FLOAT',
};

/** DSF, DSDIFF and WavPack hold DSD, which the decoder proxy decodes; DST, the compressed DSDIFF, is named by its codec. See docs/app/decoded-formats.md */
const toDsdName = ({ codec, container }: ReadFormat) => {
  if (/^wavpack/i.test(container ?? '')) return /^dsd/i.test(codec ?? '') ? 'DSD' : undefined;
  return /^(dsf|dsdiff)/i.test(container ?? '') && (!codec || /^dsd/i.test(codec)) ? 'DSD' : undefined;
};

/** Only AAC, FLAC, Opus, Vorbis, MP3, MP2, AC-3, E-AC-3, DTS, TrueHD, MLP and PCM are decoded from Matroska and WebM; another codec in them is named by its container, so it is not taken for one that is decoded. See docs/app/decoded-formats.md */
const toMatroskaName = ({ codec, container }: ReadFormat) => {
  if (!codec || !/matroska|webm/i.test(container ?? '')) return undefined;
  const name = (codec ?? '').replace(/\s.*/, '').toUpperCase();
  if (matroskaCodecs.includes(name)) return undefined;
  return matroskaAliases[name] ?? `MATROSKA-${name}`;
};

const cafCodecs: Record<string, string | undefined> = {
  PCM: 'CAF',
  ALAC: 'ALAC',
  AAC: 'AAC',
  'IMA4 ADPCM': 'IMA4',
  'MPEG-1 Layer II': 'MP2',
  'MPEG-1 Layer III': 'MP3',
  'ITU-T G.711 A-law': 'ALAW',
  'ITU-T G.711 mu-law': 'MULAW',
};

/** Only PCM, AAC, IMA4, MP2, MP3, ALAC, A-law and µ-law are decoded from CAF; another codec in it (MPEG layer I, which has no decoder in the library) is named by its container and not stored. See docs/app/decoded-formats.md */
const toCafName = ({ codec, container }: ReadFormat) => {
  if (!codec || !/^caf$/i.test(container ?? '')) return undefined;
  return cafCodecs[codec] ?? `CAF-${codec.toUpperCase()}`;
};

/** Windows Media Audio is named WMA; the voice codecs are told apart, as only the `wmavoice` decoder plays them. See docs/app/decoded-formats.md */
const toWmaName = (codec: string | undefined) => {
  if (!/^windows media audio/i.test(codec ?? '')) return undefined;
  return /voice|speech/i.test(codec ?? '') ? 'WMA-VOICE' : 'WMA';
};

/** WAVE format tag 0x2000, which `music-metadata` calls `DVM`, is AC-3 in a WAV file; the `wav` demuxer of ffmpeg reads it. See docs/app/decoded-formats.md */
const toWavAc3Name = ({ codec, container }: ReadFormat) => (/^wave$/i.test(container ?? '') && /^dvm$/i.test(codec ?? '') ? 'AC-3' : undefined);

/** `music-metadata` knows AC-3 in MP4 but not E-AC-3, whose sample entry `ec-3` it gives as `<ec-3>`. See docs/app/decoded-formats.md */
const toMp4Ac3Name = ({ codec }: ReadFormat) => (/^<ec-3>$/i.test(codec ?? '') ? 'E-AC-3' : undefined);

/** The name the badge shows: MPEG layers are named by their common name, PCM by its container, the rest by the first word of the codec */
const toCodecName = ({ codec, container }: ReadFormat) => {
  if (!codec && !container) return null;
  const dsd = toDsdName({ codec, container });
  if (dsd) return dsd;
  const wma = toWmaName(codec);
  if (wma) return wma;
  const matroska = toMatroskaName({ codec, container });
  if (matroska) return matroska;
  const caf = toCafName({ codec, container });
  if (caf) return caf;
  const wavAc3 = toWavAc3Name({ codec, container });
  if (wavAc3) return wavAc3;
  const mp4Ac3 = toMp4Ac3Name({ codec, container });
  if (mp4Ac3) return mp4Ac3;
  if (/layer 3/i.test(codec ?? '')) return 'MP3';
  if (/layer 2/i.test(codec ?? '')) return 'MP2';
  const name = !codec || /^pcm/i.test(codec) ? (container ?? '') : codec;
  return containerCodecs[name.toUpperCase()] ?? name.replace(/\s.*/, '').toUpperCase();
};

const toFlag = (value: boolean | undefined) => (value === undefined ? null : Number(value));

/** The encoding of a file; a variable bitrate shows in the profile of the codec (`VBR`, `V0`), a constant (`CBR`) or an average (`ABR`) one does not */
const readAudioFormat = (format: ReadFormat): AudioFormat => ({
  codec: toCodecName(format),
  bitDepth: isDsdCodec(toCodecName(format)) ? 1 : (format.bitsPerSample ?? null),
  sampleRate: format.sampleRate ?? null,
  bitrate: format.bitrate ? Math.round(format.bitrate) : null,
  vbr: format.codecProfile ? Number(/^V/i.test(format.codecProfile)) : null,
  lossless: toFlag(format.lossless ?? (isDsdCodec(toCodecName(format)) || /lossless/i.test(format.codec ?? '') ? true : undefined)),
});

export default readAudioFormat;
