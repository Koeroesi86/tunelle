import { finished, type Readable } from 'stream';
import { liveMargin, maxLiveLag } from '@shared/constants/live-edge';

/** How far a WAV header is looked for in a stream */
const headerLimit = 64 * 1024;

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
const createBacklog = () => {
  let chunks: Buffer[] = [];
  let length = 0;
  let layout: Layout | undefined;
  let head: Buffer | undefined = Buffer.alloc(0);

  const append = (chunk: Buffer) => {
    chunks.push(chunk);
    length += chunk.length;
  };

  // whole frames only, so the samples that follow stay in step with what was read before
  const trim = ({ byteRate, frameSize }: Layout) => {
    if (length <= maxLiveLag * byteRate) return;

    const dropped = Math.floor((length - liveMargin * byteRate) / frameSize) * frameSize;
    const rest = Buffer.concat(chunks).subarray(dropped);
    chunks = [rest];
    length = rest.length;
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
    const samples = bytes.subarray(header.length);
    if (samples.length) push(samples);
  };

  const push = (chunk: Buffer) => {
    if (head) return readHead(Buffer.concat([head, chunk]));

    append(chunk);
    if (layout) trim(layout);
  };

  return {
    push,
    take: () => {
      if (header) {
        const first = header;
        header = undefined;
        return first;
      }
      const chunk = chunks.shift();
      length -= chunk?.length ?? 0;
      return chunk;
    },
    /** A stream that ends inside its header is handed on as it is */
    end: () => {
      if (head?.length) header = head;
      head = undefined;
    },
  };
};

/**
 * The bytes of a station that is read as it arrives, so that its connection does not hold old audio back:
 * what the reader is too far behind on is dropped. See docs/app/native-engine.md
 */
export const atLiveEdge = (audio: Readable): AsyncGenerator<Buffer> => {
  const backlog = createBacklog();
  let over = false;
  let failure: Error | undefined;
  let wake: (() => void) | undefined;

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
