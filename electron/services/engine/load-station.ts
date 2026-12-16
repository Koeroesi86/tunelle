import type { Readable } from 'stream';
import { reportFailure } from '../../protocols/radio-protocol';
import { openRadioStream, type RadioStreamDeps } from '../../protocols/radio-proxy';
import { stationUuidSchema } from '../../schemas/routes';
import type { Engine, NextTrack } from './engine';
import { atLiveEdge } from './live-edge';
import { serveBytes } from './serve-bytes';

const serveStation = (engine: Engine, uuid: string, audio: Readable, signal: AbortSignal, next?: NextTrack) => {
  if (signal.aborted) {
    audio.destroy();
    return false;
  }
  const chunks = atLiveEdge(audio, uuid);
  serveBytes(engine, uuid, { read: () => chunks }, signal, next);
  // after the listener of `serveBytes`, so the read knows that it was ended
  signal.addEventListener('abort', () => audio.destroy(), { once: true });
  return true;
};

/**
 * Loads a station into the engine at the live edge; aborting the signal closes the connection. Given a `next` it is queued, connected late.
 * False when nothing was loaded; why is told to `onFailure`. See docs/app/native-engine-gapless.md
 */
export const loadStation = async (engine: Engine, uuid: string, signal: AbortSignal, deps: RadioStreamDeps, next?: NextTrack) => {
  if (!stationUuidSchema.safeParse(uuid).success) return false;
  // a failed start has nothing whose end would close the connection
  const failed = new AbortController();

  try {
    const { audio } = await openRadioStream(uuid, AbortSignal.any([signal, failed.signal]), deps);
    return serveStation(engine, uuid, audio, signal, next);
  } catch (error) {
    failed.abort();
    reportFailure(uuid, error, signal, deps);
    return false;
  }
};
