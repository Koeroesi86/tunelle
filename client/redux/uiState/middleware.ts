import type { Track } from '@shared/types/library';
import { toRadioTrack } from '../../domain/radio-track';
import { actionMiddleware, onAction } from '../on-action';
import type { Store } from '../on-action';
import type { UiState } from '../types';
import { queuePositionOf, resolveUpNext } from '../../domain/up-next';
import { isGone } from '../../domain/gone-items';

const pickPrevious = (state: UiState): Track | undefined => {
  const { nowPlaying, repeat, shuffle, played, goneItems } = state;
  const isThere = ({ path }: Track) => !isGone(goneItems, path);
  if (shuffle) return played.findLast(isThere);

  return nowPlaying.slice(0, Math.max(Math.ceil(queuePositionOf(state)), 0)).findLast(isThere) ?? (repeat ? nowPlaying.findLast(isThere) : undefined);
};

const playNext = (store: Store) => {
  const state = store.getState().uiState;

  const upNext = resolveUpNext(state);
  // with nothing left to play the current song stays and playback stops, and it is not history yet: Previous would play it again
  if (!upNext) return void store.dispatch({ type: 'SET_PLAYING', payload: { isPlaying: false } });

  // shuffle keeps the history with repeat as well, so Previous can step back through it
  if (!state.repeat || state.shuffle) store.dispatch({ type: 'ADD_PLAYED', payload: { track: state.currentSong } });
  store.dispatch({ type: 'PLAY_TRACK', payload: { track: { ...upNext } } });
};

const playPrevious = (store: Store) => {
  const state = store.getState().uiState;
  const previous = pickPrevious(state);
  if (!previous) return;

  if (state.shuffle) store.dispatch({ type: 'POP_PLAYED', payload: {} });
  store.dispatch({ type: 'PLAY_TRACK', payload: { track: { ...previous } } });
};

const firstThere = (store: Store, tracks: Track[]) => tracks.find(({ path }) => !isGone(store.getState().uiState.goneItems, path));

const queueMiddleware = actionMiddleware((store) => [
  onAction('TRACK_ENDED', () => store.dispatch({ type: 'NEXT_SONG', payload: {} })),
  onAction('FORCE_PLAY_TRACK', ({ payload }) => {
    store.dispatch({ type: 'CLEAR_PLAYED', payload: {} });
    store.dispatch({ type: 'PLAY_TRACK', payload: { track: payload.track } });
  }),
  onAction('PLAY_RADIO_STATION', ({ payload }) => store.dispatch({ type: 'PLAY_TRACKS', payload: { tracks: [toRadioTrack(payload.station)] } })),
  onAction('NEXT_SONG', () => playNext(store)),
  onAction('PREVIOUS_SONG', () => playPrevious(store)),
  onAction('PLAY_TRACKS', ({ payload }) => {
    const first = firstThere(store, payload.tracks);
    // a list of items that are all gone has nothing to play: the player does not claim to play without a song
    if (first) store.dispatch({ type: 'PLAY_TRACK', payload: { track: first } });
  }),
  // with nothing loaded the first track that is added starts playing, as it is the only thing to play
  ...(['ADD_TO_QUEUE', 'PLAY_NEXT'] as const).map((type) =>
    onAction(type, ({ payload }) => {
      const first = firstThere(store, payload.tracks);
      if (!store.getState().uiState.currentSong && first) store.dispatch({ type: 'PLAY_TRACK', payload: { track: first } });
    })
  ),
  onAction('CLICK_NOTIFICATION', () => store.dispatch({ type: 'SET_TAB', payload: { tab: 'now-playing' } })),
]);

/** Keeps the track that follows the current one in the state after every action, so the player can load it early */
const syncUpNext = (store: Store) => {
  const { uiState } = store.getState();
  const upNext = resolveUpNext(uiState) ?? null;
  if (upNext?.path !== uiState.upNext?.path) store.dispatch({ type: 'SET_UP_NEXT', payload: { track: upNext } });
};

/** Asks about the tracks that an action put in the queue, so those of an item that is gone are marked and passed over */
const checkAdded = (store: Store, before: Track[]) => {
  const { nowPlaying } = store.getState().uiState;
  if (nowPlaying === before) return;

  const known = new Set(before.map(({ path }) => path));
  const paths = nowPlaying.map(({ path }) => path).filter((path) => !known.has(path));
  if (paths.length > 0) store.dispatch({ type: 'CHECK_SOURCE_ITEMS', payload: { paths } });
};

const middleware: typeof queueMiddleware = (store) => {
  const withHandlers = queueMiddleware(store);

  return (next) => {
    const dispatch = withHandlers(next);

    return (action) => {
      const before = store.getState().uiState.nowPlaying;
      const result = dispatch(action);
      syncUpNext(store);
      checkAdded(store, before);
      return result;
    };
  };
};

export default middleware;
