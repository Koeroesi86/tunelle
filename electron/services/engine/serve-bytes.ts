import { logError } from '../../utils/log-error';
import type { WindowedTrack } from '../../protocols/windowed-track';
import type { Engine } from './engine';

/** One read of the track from an offset, for one load of the engine */
interface Read {
  id: number;
  at: number;
  /** What the last chunk had more than the engine asked for */
  rest: Buffer;
  chunks: AsyncGenerator<Buffer>;
  stop: AbortController;
}

const openRead = (source: WindowedTrack, id: number, offset: number): Read => {
  const stop = new AbortController();
  return { id, at: offset, rest: Buffer.alloc(0), chunks: source.read(offset, source.size - 1, stop.signal), stop };
};

const close = (read: Read | undefined) => {
  read?.stop.abort();
  // behind a `next()` that waits this settles only once that one has
  read?.chunks.return(undefined).catch(logError);
};

/** No bytes when the track has no more, or could not be read: the engine ends the track there */
const nextPiece = async (read: Read) => {
  if (read.rest.length) return read.rest;
  const next = await read.chunks.next().catch(logError);
  return next?.value ?? Buffer.alloc(0);
};

/** Loads a WAV that is not a file into the engine and answers what it asks for, until the signal aborts. See docs/app/native-engine.md */
export const serveBytes = (engine: Engine, path: string, source: WindowedTrack, signal: AbortSignal) => {
  let current: Read | undefined;

  const stopListening = engine.onEvent(async (event) => {
    if (event.event !== 'need') return;
    // another offset is a seek: what is being read is of no use any more
    if (current?.id !== event.id || current.at !== event.offset) {
      close(current);
      current = openRead(source, event.id, event.offset);
    }
    const read = current;
    const piece = await nextPiece(read);
    if (read !== current || signal.aborted) return;
    const sent = piece.subarray(0, event.bytes);
    read.rest = piece.subarray(sent.length);
    read.at += sent.length;
    engine.sendData(event.id, event.offset, sent);
  });

  signal.addEventListener(
    'abort',
    () => {
      stopListening();
      close(current);
      current = undefined;
    },
    { once: true }
  );
  engine.send({ cmd: 'load', path, size: source.size });
};
