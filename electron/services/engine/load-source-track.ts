import { sourcePathSchema } from '@shared/schemas/sources';
import { arrivalOf } from '../../protocols/decoded-track';
import { holdFile } from '../../protocols/held-files';
import { downloadSource, stalled } from '../../protocols/source-download';
import { downloadedFormat } from '../../protocols/source-format';
import type { Sources } from '../sources/sources';
import type { Engine, NextTrack } from './engine';
import { loadTrack } from './load-track';

/**
 * Loads a track of a server into the engine: it is downloaded first and then takes the way of a file of the library.
 * The signal is the life of the load, as for `loadTrack`. False when nothing was loaded.
 */
export const loadSourceTrack = async (
  engine: Engine,
  path: string,
  signal: AbortSignal,
  sources: Pick<Sources, 'playerOf'>,
  failed: () => void,
  next?: NextTrack
) => {
  const ref = sourcePathSchema.safeParse(path).data;
  const client = ref && (await sources.playerOf(ref.serverId));
  if (!ref || !client) return false;

  arrivalOf(signal);
  const file = await downloadSource(path, client, ref.id, signal).catch(() => undefined);
  if (!file || file === stalled || signal.aborted) return false;
  // the download folder keeps only a few files
  signal.addEventListener('abort', holdFile(file), { once: true });
  return loadTrack(engine, { path: file, ...(await downloadedFormat(file)) }, signal, failed, next);
};
