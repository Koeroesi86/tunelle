import { missingDecoders } from '@shared/ffmpeg/codec-decoders';
import { decoders } from '../../protocols/ffmpeg-program';
import { probeFfmpeg } from './ffmpeg-probe';

/** The codecs of the library that no decoder in use plays, with the ffmpeg decoders that would; the tracks of them stay in the library and are marked. See docs/app/custom-ffmpeg.md */
export const missingCodecDecoders = async () => {
  const probes = await Promise.all((await decoders()).map(({ ffmpeg, host }) => probeFfmpeg(ffmpeg, host)));
  return missingDecoders(probes.flatMap((probe) => probe.decoders));
};
