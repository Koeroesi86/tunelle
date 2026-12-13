import type { Readable } from 'stream';
import { reportFailure } from '../../protocols/radio-protocol';
import { openRadioStream, type RadioStreamDeps } from '../../protocols/radio-proxy';
import { stationUuidSchema } from '../../schemas/routes';
import type { Engine } from './engine';
import { atLiveEdge } from './live-edge';
import { serveBytes } from './serve-bytes';

const serveStation = (engine: Engine, uuid: string, audio: Readable, signal: AbortSignal) => {
  if (signal.aborted) {
    audio.destroy();
    return false;
  }
  const chunks = atLiveEdge(audio);
  serveBytes(engine, uuid, { read: () => chunks }, signal);
  // after the listener of `serveBytes`, so the read knows that it was ended
  signal.addEventListener('abort', () => audio.destroy(), { once: true });
  return true;
};

/**
 * Loads a station into the engine: its decode as it arrives, kept at the live edge. Aborting the signal closes the connection to the station.
 * False when nothing was loaded; why a station did not start is told to `onFailure`.
 */
export const loadStation = async (engine: Engine, uuid: string, signal: AbortSignal, deps: RadioStreamDeps) => {
  if (!stationUuidSchema.safeParse(uuid).success) return false;
  // a failed start has nothing whose end would close the connection
  const failed = new AbortController();

  try {
    const { audio } = await openRadioStream(uuid, AbortSignal.any([signal, failed.signal]), deps);
    return serveStation(engine, uuid, audio, signal);
  } catch (error) {
    failed.abort();
    reportFailure(uuid, error, signal, deps);
    return false;
  }
};
