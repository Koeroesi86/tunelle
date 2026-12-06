import type { Track } from '@shared/types/library';
import { isGone } from './gone-items';

interface QueueState {
  nowPlaying: Track[];
  currentSong: Track | null;
  repeat: boolean;
  shuffle: boolean;
  played: Track[];
  upNext: Track | null;
  goneItems: string[];
  removedAt?: number;
}

/** Where the current song is in the queue; half a step before the place it was removed from, and -1 when it was never there */
export const queuePositionOf = ({ nowPlaying, currentSong, removedAt }: Pick<QueueState, 'nowPlaying' | 'currentSong' | 'removedAt'>) => {
  const index = nowPlaying.findIndex(({ path }) => path === currentSong?.path);
  return index === -1 && removedAt !== undefined ? removedAt - 0.5 : index;
};

const sequentialNext = (state: QueueState): Track | undefined => {
  const { nowPlaying, repeat, goneItems } = state;
  const isThere = ({ path }: Track) => !isGone(goneItems, path);

  return nowPlaying.slice(Math.floor(queuePositionOf(state)) + 1).find(isThere) ?? (repeat ? nowPlaying.find(isThere) : undefined);
};

// the track that was chosen stays while it is still a valid pick, so the next track does not change under a player that loaded it
const shuffledNext = ({ nowPlaying, currentSong, repeat, played, upNext, goneItems }: QueueState): Track | undefined => {
  const heard = new Set((repeat ? [] : played).map(({ path }) => path));
  const there = nowPlaying.filter(({ path }) => !isGone(goneItems, path));
  const candidates = there.filter(({ path }) => path !== currentSong?.path && !heard.has(path));
  const kept = candidates.find(({ path }) => path === upNext?.path);
  const current = there.find(({ path }) => path === currentSong?.path);

  return kept ?? candidates[Math.floor(Math.random() * candidates.length)] ?? (repeat ? current : undefined);
};

/** The track that follows the current one, past those that are gone; undefined when the queue ends there */
export const resolveUpNext = (state: QueueState): Track | undefined => (state.shuffle ? shuffledNext(state) : sequentialNext(state));
