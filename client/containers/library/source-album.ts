import type { Dispatch } from 'redux';
import type { AlbumSummary } from '@shared/types/library';
import type { AppAction } from '../../redux/types';
import { fetchAlbum } from '../../services/library-api';

/** Opening or playing an album of a server: its page opens before the server answered, as that can take long, and says when it did not */
export const sourceAlbumActions = (dispatch: Dispatch<AppAction>) => {
  const unloaded = ({ trackCount: _trackCount, ...album }: AlbumSummary) => ({ ...album, tracks: [] });
  const select = (album: AlbumSummary, failed?: boolean) => dispatch({ type: 'SELECT_ALBUM', payload: { album: unloaded(album), failed } });

  return {
    openAlbum: (summary: AlbumSummary) => {
      select(summary);
      return fetchAlbum(summary)
        .then((album) => dispatch({ type: 'SOURCE_ALBUM_ANSWERED', payload: { album } }))
        .catch((error) => {
          console.error(error);
          dispatch({ type: 'SOURCE_ALBUM_ANSWERED', payload: { album: unloaded(summary), failed: true } });
        });
    },
    playAlbum: (summary: AlbumSummary) =>
      fetchAlbum(summary)
        .then(({ tracks }) => dispatch({ type: 'PLAY_TRACKS', payload: { tracks } }))
        .catch((error) => {
          console.error(error);
          select(summary, true);
        }),
  };
};
