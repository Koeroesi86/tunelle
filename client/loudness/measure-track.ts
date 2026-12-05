import type { MeasureResult } from '@shared/types/loudness';
import { summarise } from './summarise';
import { measureWav } from './wav-stream';

/** The address of a track of the library (`/track` of electron/protocols/tunelle-protocol.ts), marked as a measurement so the player's decodes go first */
const trackUrl = (path: string) => `tunelle://app/track?path=${encodeURIComponent(path)}&measure`;

/**
 * The measurement of a track of the library: the decoded WAV that the route serves is read as it arrives and measured chunk by chunk, however long
 * the track is. `progress` is called whenever a chunk is read, which tells the main process that a slow drive is not a stuck one
 */
export const measureTrack = async (id: number, path: string, progress: () => void): Promise<MeasureResult> => {
  const response = await fetch(trackUrl(path)).then(
    (answer) => (answer.ok ? answer : undefined),
    () => undefined
  );
  const stats = response ? await measureWav(response, progress) : 'unreadable';
  if (stats === 'unreadable' || stats === 'undecodable') return { id, outcome: stats };

  const summary = summarise([stats]);
  return summary ? { id, outcome: 'measured', ...summary } : { id, outcome: 'silent' };
};
