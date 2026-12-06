import { expect } from 'vitest';
import { readFfmpegState } from './services/ffmpeg/ffmpeg-state';

/**
 * What a test with `TUNELLE_FFMPEG` must show: the binary of the user decoded every track itself. A decode that went on with the bundled binary gives the same samples,
 * so the samples alone do not tell; the records do. See docs/app/custom-ffmpeg-tested.md
 */
export const expectNoFallbacks = () => expect(readFfmpegState().records).toEqual([]);
