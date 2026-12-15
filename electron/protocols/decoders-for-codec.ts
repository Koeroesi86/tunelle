import { extname } from 'path';
import { codecDecoders } from '@shared/ffmpeg/codec-decoders';
import { probeFfmpeg, type FfmpegProbe } from '../services/ffmpeg/ffmpeg-probe';
import { decoders, type Decoder } from './ffmpeg-program';

/** The ffmpeg demuxers that read a file of an extension, any one of them will do. See docs/app/custom-ffmpeg.md */
export const extensionDemuxers: Record<string, string[]> = {
  flac: ['flac'],
  m4a: ['mov'],
  m4b: ['mov'],
  m4r: ['mov'],
  aac: ['aac'],
  mp3: ['mp3'],
  mp2: ['mp3'],
  m2a: ['mp3'],
  spx: ['ogg'],
  oga: ['ogg'],
  ogg: ['ogg'],
  opus: ['ogg'],
  wav: ['wav'],
  ape: ['ape'],
  wv: ['wv'],
  aif: ['aiff'],
  aiff: ['aiff'],
  aifc: ['aiff'],
  dsf: ['dsf'],
  dff: ['iff', 'dsdiff'],
  wma: ['asf'],
  asf: ['asf'],
  mka: ['matroska'],
  weba: ['matroska'],
  w64: ['w64'],
  caf: ['caf'],
  ac3: ['ac3'],
  eac3: ['eac3'],
  dts: ['dts'],
  amr: ['amr'],
  tta: ['tta'],
  tak: ['tak'],
  mpc: ['mpc', 'mpc8'],
  '3gp': ['mov'],
};

interface Probed {
  decoder: Decoder;
  probe: FfmpegProbe;
}

/**
 * Those that have one of the names, or all of them when no name is needed or none has one.
 * One whose probe failed stays: only the bundled one gets here, and it is used without passing the probe
 */
const having = (all: Probed[], list: 'decoders' | 'demuxers', names: string[] | undefined) => {
  const has = ({ probe }: Probed) => probe[list].some((name) => names?.includes(name));
  return all.some(has) ? all.filter((one) => !one.probe.usable || has(one)) : all;
};

/**
 * The decoders that have an ffmpeg decoder for the codec and a demuxer for the file, in the order they are tried, so a binary that can not play it is not started for it.
 * A part that is not known, or that none has, filters nothing: the failure then comes from ffmpeg and is recorded. See docs/app/custom-ffmpeg.md
 */
export const decodersFor = async (codec: string | null, source = '') => {
  const all = await decoders();
  const names = codec ? codecDecoders[codec] : undefined;
  const demuxers = extensionDemuxers[extname(source).slice(1).toLowerCase()];
  if (!names && !demuxers) return all;

  const probed = await Promise.all(all.map(async (decoder) => ({ decoder, probe: await probeFfmpeg(decoder.ffmpeg, decoder.host) })));
  return having(having(probed, 'decoders', names), 'demuxers', demuxers).map(({ decoder }) => decoder);
};
