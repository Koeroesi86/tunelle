import type { Dispatch } from 'redux';
import type { AlbumSummary } from '@shared/types/library';
import type { AppAction } from '../../redux/types';
import { fetchAlbum } from '../../services/library-api';
import { unloadedAlbum } from '../../domain/unloaded-album';

/** Opening or playing an album of a server: its page opens before the server answered, as that can take long, and says when it did not */
export const sourceAlbumActions = (dispatch: Dispatch<AppAction>) => ({
  openAlbum: (summary: AlbumSummary) => {
    dispatch({ type: 'SELECT_ALBUM', payload: { album: unloadedAlbum(summary), loading: true } });
    return fetchAlbum(summary)
      .then((album) => dispatch({ type: 'SOURCE_ALBUM_ANSWERED', payload: { album } }))
      .catch((error) => {
        console.error(error);
        dispatch({ type: 'SOURCE_ALBUM_ANSWERED', payload: { album: unloadedAlbum(summary), failed: true } });
      });
  },
  playAlbum: (album: AlbumSummary) => dispatch({ type: 'PLAY_SOURCE_ALBUM', payload: { album } }),
});
