import { playableFile, type PlayableTrack } from '../../protocols/decoded-track';
import { holdFile } from '../../protocols/held-files';
import { windowedTrack } from '../../protocols/windowed-track';
import type { Engine, NextTrack } from './engine';
import { serveBytes } from './serve-bytes';

/**
 * Loads a track of the library into the engine, from the windows of its decode or else from the whole decode. The signal is the life
 * of the load: abort it before another load, or once the engine says `advanced` past a track queued with `next`. False when nothing was loaded.
 */
export const loadTrack = async (engine: Engine, track: PlayableTrack, signal: AbortSignal, failed: () => void, next?: NextTrack) => {
  const depth = track.bitDepth ?? undefined;
  const windowed = await windowedTrack(track, signal);
  if (windowed && !signal.aborted) {
    serveBytes(engine, track.path, { ...windowed, depth }, signal, next, failed);
    return true;
  }

  const file = await playableFile(track, signal);
  if (!file || signal.aborted) return false;
  // the engine reads the copy as it plays, so the eviction leaves it
  signal.addEventListener('abort', holdFile(file), { once: true });
  engine.send({ cmd: 'load', path: file, depth, next });
  return true;
};
