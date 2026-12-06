import { codecDecoders } from '@shared/ffmpeg/codec-decoders';
import { probeFfmpeg } from '../services/ffmpeg/ffmpeg-probe';
import { decoders } from './ffmpeg-program';

/**
 * The decoders that have an ffmpeg decoder for the codec, in the order they are tried, so a binary that can not play it is not started for it.
 * All of them when the codec is not known or needs no named decoder, and when none has it: the failure then comes from ffmpeg and is recorded. See docs/app/custom-ffmpeg.md
 */
export const decodersFor = async (codec: string | null) => {
  const all = await decoders();
  const names = codec ? codecDecoders[codec] : undefined;
  if (!names) return all;

  const capable = (
    await Promise.all(
      all.map(async (decoder) => ((await probeFfmpeg(decoder.ffmpeg, decoder.host)).decoders.some((name) => names.includes(name)) ? [decoder] : []))
    )
  ).flat();
  return capable.length > 0 ? capable : all;
};
