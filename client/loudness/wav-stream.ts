import { createBlockMeter, type BlockStats } from './block-energies';

/** The samples of the WAV that `/track` serves: integer PCM of 16, 24 or 32 bit, or 32 bit float (electron/protocols/wav-header.ts) */
interface WavFormat {
  channels: number;
  sampleRate: number;
  bytesPerSample: number;
  float: boolean;
}

interface Header {
  format: WavFormat;
  dataStart: number;
}

const pcm = 1;
const ieeeFloat = 3;
/** `WAVE_FORMAT_EXTENSIBLE`, which ffmpeg writes for 24 bit and for more than 2 channels: the real tag is the first two bytes of the sub format at byte 24 */
const extensible = 0xfffe;
const extensibleSize = 40;
const chunkHeaderSize = 8;

const idAt = (bytes: Uint8Array, offset: number) => String.fromCharCode(...bytes.subarray(offset, offset + 4));

const formatOf = (view: DataView, offset: number, size: number): WavFormat | undefined => {
  const declared = view.getUint16(offset, true);
  const tag = declared === extensible && size >= extensibleSize ? view.getUint16(offset + 24, true) : declared;
  const bytesPerSample = view.getUint16(offset + 14, true) / 8;
  const supported = tag === ieeeFloat ? bytesPerSample === 4 : tag === pcm && [2, 3, 4].includes(bytesPerSample);
  const channels = view.getUint16(offset + 2, true);
  return supported && channels > 0 ? { channels, sampleRate: view.getUint32(offset + 4, true), bytesPerSample, float: tag === ieeeFloat } : undefined;
};

/** Reads the chunks up to `data`: 'more' while the header is not whole, undefined for what is no WAV that the route serves */
const readHeader = (bytes: Uint8Array, offset = 12, format?: WavFormat): Header | 'more' | undefined => {
  if (bytes.length < 12) return 'more';
  if (!['RIFF', 'RF64'].includes(idAt(bytes, 0)) || idAt(bytes, 8) !== 'WAVE') return undefined;
  if (bytes.length < offset + chunkHeaderSize) return 'more';

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  const id = idAt(bytes, offset);
  const size = view.getUint32(offset + 4, true);
  if (id === 'data') return format && { format, dataStart: offset + chunkHeaderSize };
  // a chunk is padded to an even size
  const next = offset + chunkHeaderSize + size + (size % 2);
  if (id !== 'fmt ') return readHeader(bytes, next, format);
  if (bytes.length < offset + chunkHeaderSize + Math.min(size, extensibleSize)) return 'more';

  const found = formatOf(view, offset + chunkHeaderSize, size);
  return found && readHeader(bytes, next, found);
};

const sampleAt = (view: DataView, offset: number, { bytesPerSample, float }: WavFormat) => {
  if (float) return view.getFloat32(offset, true);
  if (bytesPerSample === 2) return view.getInt16(offset, true) / 0x8000;
  if (bytesPerSample === 4) return view.getInt32(offset, true) / 0x80000000;
  // 24 bit: the top byte is signed, the other two fill it up
  return ((view.getInt8(offset + 2) << 16) | view.getUint16(offset, true)) / 0x800000;
};

/** The whole frames of the bytes as a piece of each channel */
const deinterleave = (bytes: Uint8Array, format: WavFormat) => {
  const frameSize = format.channels * format.bytesPerSample;
  const frames = Math.floor(bytes.length / frameSize);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  return Array.from({ length: format.channels }, (_, channel) =>
    Float32Array.from({ length: frames }, (_, frame) => sampleAt(view, frame * frameSize + channel * format.bytesPerSample, format))
  );
};

const join = (first: Uint8Array, second: Uint8Array) => {
  const bytes = new Uint8Array(first.length + second.length);
  bytes.set(first);
  bytes.set(second, first.length);
  return bytes;
};

const frameBytes = ({ channels, bytesPerSample }: WavFormat) => channels * bytesPerSample;

interface Reading {
  pending: Uint8Array;
  header?: Header;
  meter?: ReturnType<typeof createBlockMeter>;
}

/** Takes the bytes of one chunk: the header when it is whole, then the whole frames that there are */
const take = (reading: Reading, bytes: Uint8Array): 'undecodable' | undefined => {
  reading.pending = join(reading.pending, bytes);
  const found = reading.header ?? readHeader(reading.pending);
  if (found === 'more') return undefined;
  if (!found) return 'undecodable';

  if (!reading.header) {
    reading.header = found;
    reading.meter = createBlockMeter(found.format.channels, found.format.sampleRate);
    reading.pending = reading.pending.subarray(found.dataStart);
  }
  const whole = reading.pending.length - (reading.pending.length % frameBytes(found.format));
  reading.meter?.push(deinterleave(reading.pending.subarray(0, whole), found.format));
  reading.pending = reading.pending.slice(whole);
  return undefined;
};

type Outcome = 'unreadable' | 'undecodable' | 'done' | undefined;

/** One chunk: the failure it caused, 'done' at the end of the stream, undefined to go on */
const readChunk = async (reader: ReadableStreamDefaultReader<Uint8Array>, reading: Reading, progress: () => void): Promise<Outcome> => {
  const chunk = await reader.read().catch(() => undefined);
  if (!chunk) return 'unreadable';
  if (chunk.done) return 'done';
  const failure = take(reading, chunk.value);
  progress();
  return failure;
};

const readAll = async (reader: ReadableStreamDefaultReader<Uint8Array>, reading: Reading, progress: () => void) => {
  let outcome: Outcome;
  while (!outcome) outcome = await readChunk(reader, reading, progress);
  return outcome === 'done' ? undefined : outcome;
};

/**
 * Measures the WAV of an answer as it arrives, a chunk at a time, so the decoded sound of a long file is never in memory whole. The file is measured
 * at its own rate (the filters follow it), as the route serves it with no resampling. See docs/app/loudness-background.md
 */
export const measureWav = async (response: Response, progress: () => void): Promise<BlockStats | 'unreadable' | 'undecodable'> => {
  const reader = response.body?.getReader();
  const reading: Reading = { pending: new Uint8Array(0) };
  const failure = reader ? await readAll(reader, reading, progress).finally(() => reader.cancel().catch(() => undefined)) : 'unreadable';
  return failure ?? reading.meter?.finish() ?? 'unreadable';
};
