import type { AlbumSummary } from '@shared/types/library';
import { unloadedAlbum } from '../../domain/unloaded-album';
import { fetchAlbum } from '../../services/library-api';
import { actionMiddleware, onAction } from '../on-action';
import type { Store } from '../on-action';
import type { UiState } from '../types';

const isSamePage = (before: UiState, now: UiState) =>
  before.tab === now.tab && before.onlineView === now.onlineView && before.selectedAlbum === now.selectedAlbum;

const play = async (store: Store, album: AlbumSummary) => {
  const before = store.getState().uiState;
  const tracks = await fetchAlbum(album)
    .then((answer) => answer.tracks)
    .catch((error) => {
      console.error(error);
      return undefined;
    });
  // something else was chosen to be played meanwhile
  if (store.getState().uiState.awaitedAlbum !== album.path) return;

  store.dispatch({ type: 'SOURCE_ALBUM_PLAY_ANSWERED' });
  if (tracks?.length) {
    store.dispatch({ type: 'PLAY_TRACKS', payload: { tracks } });
    return;
  }

  // the page of the album says why nothing plays, unless the person went elsewhere meanwhile
  if (!isSamePage(before, store.getState().uiState)) return;

  store.dispatch({ type: 'SELECT_ALBUM', payload: { album: unloadedAlbum(album), failed: tracks ? undefined : true } });
};

/** Plays an album of a server once its tracks arrive, which can take long. See docs/app/internet-archive.md */
export default actionMiddleware((store) => [
  onAction('PLAY_SOURCE_ALBUM', ({ payload }) => {
    // this runs before the reducer, so an album that is awaited already was asked for before
    if (store.getState().uiState.awaitedAlbum !== payload.album.path) play(store, payload.album);
  }),
]);
