import type { DatabaseSync as Database } from 'node:sqlite';
import { sourcePathSchema } from '@shared/schemas/sources';
import type { EngineControl, EngineEvent, EnginePlayerEvent } from '@shared/schemas/engine';
import { radioUuidOf } from '@shared/utils/radio-path';
import type { RadioStreamDeps } from '../../protocols/radio-proxy';
import { findServableTrack } from '../../protocols/serve-track';
import type { Sources } from '../sources/sources';
import type { Engine, NextTrack } from './engine';
import { loadSourceTrack } from './load-source-track';
import { loadStation } from './load-station';
import { loadTrack } from './load-track';

interface EnginePlayerDeps {
  database: Database;
  sources: Pick<Sources, 'playerOf'>;
  radio: RadioStreamDeps;
}

/**
 * The player of the main process: takes the track paths of the page, feeds the engine and owns the life of each load.
 * Every event of the engine but `need` goes to `listener`. See docs/app/native-engine.md
 */
export const createEnginePlayer = (
  engine: Engine,
  { database, sources, radio }: EnginePlayerDeps,
  listener: (event: EngineEvent | EnginePlayerEvent) => void
) => {
  let current = new AbortController();
  let queued = new AbortController();
  /** Settles once the current track is in the engine, as a queued one that arrives before it would be dropped */
  let loading: Promise<boolean> | undefined;
  let wantsPlay = false;
  /** Whether the engine holds a track, as it refuses a `play` without one: the page asks for it before its `load` */
  let held = false;
  /** A seek that came while the current track loaded, which the engine would drop */
  let startAt: number | undefined;

  const loadInto = async (path: string, signal: AbortSignal, next?: NextTrack) => {
    const station = radioUuidOf(path);
    // nothing follows a station, as it has no end; the page queues one only when the track before it is about to end
    if (station !== undefined) return loadStation(engine, station, signal, radio, next);
    // the page loads the current track again; a queued one is dropped, to be loaded when its turn comes
    const failed = () => (signal === current.signal ? listener({ event: 'readFailed', path }) : engine.send({ cmd: 'unqueue' }));
    if (sourcePathSchema.safeParse(path).success) return loadSourceTrack(engine, path, signal, sources, failed, next);

    const track = await findServableTrack(database, path);
    return track && !signal.aborted ? loadTrack(engine, track, signal, failed, next) : false;
  };

  const abortAll = () => {
    current.abort();
    queued.abort();
    loading = undefined;
    held = false;
    engine.send({ cmd: 'stop' });
  };

  engine.onEvent((event) => {
    if (event.event === 'need') return;
    if (event.event === 'advanced') {
      current.abort();
      current = queued;
      queued = new AbortController();
    }
    if (['ended', 'deviceLost', 'playbackFailed'].includes(event.event)) wantsPlay = false;
    listener(event);
  });

  return {
    /** False when the track could not be loaded, undefined when another load came first */
    load: async (path: string, play: boolean) => {
      abortAll();
      current = new AbortController();
      const { signal } = current;
      wantsPlay = play;
      startAt = undefined;
      const load = loadInto(path, signal);
      loading = load;
      const loaded = await load;
      if (signal.aborted) return undefined;

      loading = undefined;
      held = loaded === true;
      if (loaded && startAt !== undefined) engine.send({ cmd: 'seek', seconds: startAt });
      if (loaded && wantsPlay) engine.send({ cmd: 'play' });
      return loaded;
    },
    /** The track that follows without a gap, at this normalization gain; it replaces the one that was queued */
    queue: async (path: string, gain: number) => {
      queued.abort();
      engine.send({ cmd: 'unqueue' });
      queued = new AbortController();
      const { signal } = queued;
      await loading;
      return !signal.aborted && loadInto(path, signal, { gain });
    },
    unqueue: () => {
      queued.abort();
      engine.send({ cmd: 'unqueue' });
    },
    play: () => {
      wantsPlay = true;
      if (held) engine.send({ cmd: 'play' });
    },
    pause: () => {
      wantsPlay = false;
      if (!loading) engine.send({ cmd: 'pause' });
    },
    stop: () => {
      wantsPlay = false;
      abortAll();
    },
    control: (command: EngineControl) => {
      if (command.cmd === 'seek' && loading) {
        startAt = command.seconds;
        return;
      }
      engine.send(command);
    },
    close: () => {
      abortAll();
      engine.close();
    },
  };
};
