import { isProgressiveCodec } from '../utils/is-supported';
import { prepareDecode, type PlayableTrack } from './decoded-track';
import { maxWindows, windowReach, type Reach } from './decode-policy';
import { holdFile } from './held-files';
import type { Format } from './pcm-encoder';
import { openDecodeWindow, rawFormats, type Cursor, type Decoding, type DecodeWindow } from './decode-window';
import { probeAudio } from './probe-audio';
import { sourceSpeed } from './source-speed';
import { wavHeader, wavHeaderSize, wavSize } from './wav-header';

// See docs/app/decoder-windowed.md: a WAV of the size of the whole file, decoded into windows in memory where it is read
export interface WindowedTrack {
  size: number;
  /** The bytes from `start` to `end` of the file, each as soon as it is decoded; ends early when the decode fails or the signal aborts */
  read: (start: number, end: number, signal: AbortSignal) => AsyncGenerator<Buffer>;
}

interface Source extends Decoding {
  key: string;
  reach: Reach;
}

/** The open windows and the track of each, the one that was used longest ago first */
const windows = new Map<DecodeWindow, string>();
const layouts = new Map<string, Pick<Decoding, 'layout' | 'probedBy'>>();
const wholeOnly = new Set<string>();
const cutShortListeners = new Set<(path: string) => void>();

/** Hears of the files whose decode gave less than they said, such as one that is cut short */
export const addCutShortListener = (listener: (path: string) => void) => void cutShortListeners.add(listener);

/** Moves a window to the end of the line; one that has closed stays out */
const used = (window: DecodeWindow, key: string) => {
  if (windows.delete(window)) windows.set(window, key);
};

/** Drops windows until another one fits, those that nothing reads first; a read of a dropped window opens a new one */
const makeRoom = () =>
  [...windows.keys()]
    .sort((a, b) => Number(b.isIdle()) - Number(a.isIdle()))
    .slice(0, Math.max(windows.size - maxWindows + 1, 0))
    .forEach((window) => window.drop());

/** Stops every window as the app quits: an ffmpeg that waits for its pipe would go on without the app */
export const dropWindows = () => [...windows.keys()].forEach((window) => window.drop());

const openWindow = ({ key, reach, ...decoding }: Source, position: number) => {
  makeRoom();
  // a window that decodes on starts ffmpeg on the file again
  const release = holdFile(decoding.source);
  const window: DecodeWindow = openDecodeWindow(decoding, position, reach, {
    onFailure: (short) => {
      wholeOnly.add(key);
      // after the key is set aside, so a load that follows gets the whole decode, at the length that the file has
      if (short) cutShortListeners.forEach((listener) => listener(decoding.source));
    },
    onClose: () => {
      release();
      windows.delete(window);
    },
  });
  windows.set(window, key);
  return window;
};

const joinWindow = (source: Source, cursor: Cursor) => {
  const found = [...windows].find(([window, key]) => key === source.key && window.accepts(cursor.position))?.[0];
  const window = found ?? openWindow(source, cursor.position);
  window.join(cursor);
  return window;
};

async function* untilNone(next: () => Promise<Buffer | undefined>) {
  let bytes = await next();
  while (bytes) {
    yield bytes;
    bytes = await next();
  }
}

async function* readSamples(source: Source, cursor: Cursor, stop: number, signal: AbortSignal) {
  let window: DecodeWindow | undefined;
  /** The window that the read goes on in: the same while it keeps the cursor, another one otherwise */
  const current = () => {
    if (window?.keeps(cursor)) return window;
    window?.leave(cursor);
    window = joinWindow(source, cursor);
    return window;
  };
  const nextBytes = async (): Promise<Buffer | undefined> => {
    if (cursor.position >= stop || signal.aborted) return undefined;
    const reading = current();
    used(reading, source.key);
    const bytes = await reading.read(cursor, stop - cursor.position, signal);
    // a dropped window is replaced; otherwise the decode ended without these bytes
    return !bytes && reading.isDropped() ? nextBytes() : bytes;
  };

  try {
    yield* untilNone(nextBytes);
  } finally {
    window?.leave(cursor);
  }
}

async function* readTrack(source: Source, start: number, end: number, signal: AbortSignal) {
  const headerSize = wavHeaderSize(source.layout);
  // the header is known before anything is decoded
  if (start < headerSize && !signal.aborted) yield wavHeader(source.layout).subarray(start, end + 1);
  yield* readSamples(source, { position: Math.max(start - headerSize, 0) }, end + 1 - headerSize, signal);
}

/** The layout of the WAV of the windows: false when the track can not be decoded in them, undefined when ffprobe gave no answer */
const probeLayout = async (path: string, codec: string | null, encoder: string[]) => {
  const raw = rawFormats[encoder[encoder.length - 1]];
  const length = await probeAudio(path, codec);
  if (!length) return length;
  const { probedBy, ...frames } = length;
  // more than two channels need their speakers in the header
  const described = frames.channels <= 2 || frames.channelMask !== undefined;
  return raw && described ? { probedBy, layout: { ...frames, bytesPerSample: raw.bytesPerSample, float: raw.float } } : false;
};

/**
 * The track to serve while it is decoded in windows, for a codec with an exact length; undefined when the whole decode has to run first
 * (`playableFile`). See docs/app/decoder-windowed.md
 */
export const windowedTrack = async ({ path, ...format }: PlayableTrack, signal: AbortSignal): Promise<WindowedTrack | undefined> => {
  if (!isProgressiveCodec(format.codec) || signal.aborted) return undefined;
  const prepared = await prepareDecode(path, format satisfies Format);
  if (!prepared || wholeOnly.has(prepared.key)) return undefined;

  const { key, encoder, volume } = prepared;
  const probed = layouts.get(key) ?? (await probeLayout(path, format.codec, encoder));
  // an answer that rules the windows out is kept, so the next range does not probe again; a probe that failed is tried again
  if (probed === false) wholeOnly.add(key);
  if (!probed) return undefined;
  layouts.set(key, probed);
  const { layout, probedBy } = probed;

  const speed = await sourceSpeed(path, volume);
  const reach = windowReach(speed, layout.sampleRate * layout.channels * layout.bytesPerSample);
  const source = { key, source: path, codec: format.codec, probedBy, encoder, layout, reach };
  return { size: wavSize(layout), read: (start, end, signal) => readTrack(source, start, end, signal) };
};
