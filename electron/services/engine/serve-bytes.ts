import { logError } from '../../utils/log-error';
import type { WindowedTrack } from '../../protocols/windowed-track';
import type { Engine, NextTrack } from './engine';

/** What the engine can ask for; a live stream has no `size` and is read once, from its start */
// `depth` is the bit depth of the track, which its WAV can be wider than
type HostBytes = Pick<WindowedTrack, 'read'> & { size?: number; depth?: number };

/** One read of the track from an offset, for one load of the engine */
interface Read {
  at: number;
  /** What the last chunk had more than the engine asked for */
  rest: Buffer;
  chunks: AsyncGenerator<Buffer>;
  stop: AbortController;
}

const openRead = (source: HostBytes, offset: number): Read => {
  const stop = new AbortController();
  return { at: offset, rest: Buffer.alloc(0), chunks: source.read(offset, (source.size ?? Infinity) - 1, stop.signal), stop };
};

const close = (read: Read | undefined) => {
  read?.stop.abort();
  // behind a `next()` that waits this settles only once that one has
  read?.chunks.return(undefined).catch(logError);
};

/** No bytes when the source has no more or could not be read, undefined once the read was ended */
const nextPiece = async (read: Read) => {
  if (read.rest.length) return read.rest;
  // a read that was ended fails for that, which is nothing to tell
  const next = await read.chunks.next().catch((error: unknown) => (read.stop.signal.aborted ? undefined : logError(error)));
  return read.stop.signal.aborted ? undefined : (next?.value ?? Buffer.alloc(0));
};

/** Names each load, as the queued track is read while the one before it still is */
let loads = 0;

/** Loads a WAV that is not a file into the engine and answers what it asks for, until the signal aborts. See docs/app/native-engine.md */
export const serveBytes = (engine: Engine, path: string, source: HostBytes, signal: AbortSignal, next?: NextTrack, failed?: () => void) => {
  const id = ++loads;
  let current: Read | undefined;

  const stopListening = engine.onEvent(async (event) => {
    if (event.event !== 'need' || event.id !== id) return;
    // another offset is a seek: what is being read is of no use any more
    if (current?.at !== event.offset) {
      close(current);
      current = openRead(source, event.offset);
    }
    const read = current;
    const piece = await nextPiece(read);
    if (!piece || read !== current || signal.aborted) return;
    // a track that stops before its size was not read, which no bytes would tell the engine as its end
    if (!piece.length && read.at < (source.size ?? 0)) return failed?.();
    const sent = piece.subarray(0, event.bytes);
    read.rest = piece.subarray(sent.length);
    read.at += sent.length;
    engine.sendData(id, event.offset, sent);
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
  engine.send({ cmd: 'load', path, id, size: source.size, depth: source.depth, next });
};
