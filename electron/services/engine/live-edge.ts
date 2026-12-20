import { finished, type Readable } from 'stream';
import { maxLiveLag } from '@shared/constants/live-edge';

/** How far a WAV header is looked for in a stream */
const headerLimit = 64 * 1024;

/** A burst is over once no more than `settledSeconds` of audio arrive in `settleWindow` ms, or after `settleLimit` ms */
const settleWindow = 500;
const settledSeconds = 1;
const settleLimit = 5000;
/** The seconds a station is started and caught up with, and those for one that ran dry, as some send in lumps over a second late */
const reserve = 1;
const lumpyReserve = 4;
/** How many connections of a station ran dry. Once is a hiccup of the network or the app, so only the second time is remembered */
const dryConnections = new Map<string, number>();
const rememberedAfter = 2;

interface Layout {
  byteRate: number;
  frameSize: number;
  /** Where the samples start */
  start: number;
}

/** The layout of the samples of a WAV, undefined until the bytes hold the header up to them */
const layoutOf = (bytes: Buffer, at = 12, format?: Omit<Layout, 'start'>): Layout | undefined => {
  if (bytes.length < at + 8) return undefined;

  const id = bytes.toString('latin1', at, at + 4);
  if (id === 'data') return format && { ...format, start: at + 8 };

  const size = bytes.readUInt32LE(at + 4);
  const found = id === 'fmt ' && bytes.length >= at + 22 ? { byteRate: bytes.readUInt32LE(at + 16), frameSize: bytes.readUInt16LE(at + 20) } : format;
  return layoutOf(bytes, at + 8 + size + (size % 2), found);
};

/** What has arrived and was not read; once the header is known, its samples are kept near the newest ones */
const createBacklog = (station: string, released: () => void) => {
  let longer = (dryConnections.get(station) ?? 0) >= rememberedAfter;
  const kept = () => (longer ? lumpyReserve : reserve);
  // when the samples run out, if they are played as they are handed on
  let dryAt = Infinity;
  let chunks: Buffer[] = [];
  let length = 0;
  let layout: Layout | undefined;
  let head: Buffer | undefined = Buffer.alloc(0);

  let arrived = 0;
  // the samples wait for the burst of a station to end, so what is skipped in it is never heard
  let holding = true;
  let settling: NodeJS.Timeout | undefined;

  const append = (chunk: Buffer) => {
    chunks.push(chunk);
    length += chunk.length;
    arrived += chunk.length;
  };

  // whole frames only, so the samples that follow stay in step with what was read before
  const trim = ({ byteRate, frameSize }: Layout, lag = maxLiveLag) => {
    if (length <= lag * byteRate) return;

    const dropped = Math.floor((length - kept() * byteRate) / frameSize) * frameSize;
    dryAt -= (dropped / byteRate) * 1000;
    const rest = Buffer.concat(chunks).subarray(dropped);
    chunks = [rest];
    length = rest.length;
  };

  const release = () => {
    clearTimeout(settling);
    holding = false;
    if (layout) {
      trim(layout, kept());
      dryAt = Date.now() + (length / layout.byteRate) * 1000;
    }
    released();
  };

  const settle = (waited: number) => {
    const seen = arrived;
    settling = setTimeout(() => {
      const early = layout && (arrived - seen > settledSeconds * layout.byteRate || length < kept() * layout.byteRate);
      if (early && waited + settleWindow < settleLimit) return settle(waited + settleWindow);

      release();
    }, settleWindow);
  };

  // the first time it runs dry, the station is held again until the longer reserve is there
  const watch = ({ byteRate }: Layout, size: number) => {
    const late = Date.now() > dryAt;
    dryAt = Math.max(dryAt, Date.now()) + (size / byteRate) * 1000;
    if (!late || longer) return;

    longer = true;
    dryConnections.set(station, (dryConnections.get(station) ?? 0) + 1);
    holding = true;
    settle(0);
  };

  // the header stands apart from the samples, so it is never dropped
  let header: Buffer | undefined;

  const readHead = (bytes: Buffer) => {
    layout = layoutOf(bytes);
    head = bytes;
    if (!layout && bytes.length < headerLimit) return;

    head = undefined;
    // without a layout the bytes are handed on as they are
    header = bytes.subarray(0, layout?.start ?? bytes.length);
    if (layout) settle(0);
    else holding = false;
    const samples = bytes.subarray(header.length);
    if (samples.length) push(samples);
  };

  const push = (chunk: Buffer) => {
    if (head) return readHead(Buffer.concat([head, chunk]));

    append(chunk);
    if (!layout) return;

    if (!holding) watch(layout, chunk.length);
    trim(layout);
  };

  return {
    push,
    take: () => {
      if (header) {
        const first = header;
        header = undefined;
        return first;
      }
      if (holding) return undefined;

      const chunk = chunks.shift();
      length -= chunk?.length ?? 0;
      return chunk;
    },
    /** A stream that ends inside its header is handed on as it is */
    end: () => {
      if (head?.length) header = head;
      head = undefined;
      clearTimeout(settling);
      holding = false;
    },
  };
};

/**
 * The bytes of a station that is read as it arrives, so that its connection does not hold old audio back:
 * what the reader is too far behind on is dropped. See docs/app/native-engine.md
 */
export const atLiveEdge = (audio: Readable, station: string): AsyncGenerator<Buffer> => {
  let over = false;
  let failure: Error | undefined;
  let wake: (() => void) | undefined;
  const backlog = createBacklog(station, () => wake?.());

  audio.on('data', (chunk: Buffer) => {
    backlog.push(chunk);
    wake?.();
  });
  finished(audio, (error) => {
    failure = error ?? undefined;
    over = true;
    backlog.end();
    wake?.();
  });

  /** Undefined once the stream is over and all of it was read */
  const nextChunk = async (): Promise<Buffer | undefined> => {
    const chunk = backlog.take();
    if (chunk || over) return chunk;

    await new Promise<void>((resolve) => (wake = resolve));
    return nextChunk();
  };

  const read = async function* () {
    for (let chunk = await nextChunk(); chunk; chunk = await nextChunk()) yield chunk;
    if (failure) throw failure;
  };

  return read();
};
