import { isDsdCodec, isFloatCodec } from '../utils/is-supported';

export interface Format {
  codec: string | null;
  bitDepth: number | null;
}

/**
 * Integer audio is a WAV of at least 24 bit, as Chromium changes 16 bit samples; lossy and float audio, which can go over full scale, is 32 bit float;
 * DSD and DST, which have 1 bit, are 88.2 kHz and 24 bit whatever their rate. See docs/app/decoder-formats.md
 */
export const toEncoder = ({ codec, bitDepth }: Format, floatFile = false) => {
  if (isDsdCodec(codec)) return ['-ar', '88200', '-c:a', 'pcm_s24le'];
  if (floatFile || isFloatCodec(codec)) return ['-c:a', 'pcm_f32le'];
  return ['-c:a', (bitDepth ?? 0) > 24 ? 'pcm_s32le' : 'pcm_s24le'];
};
