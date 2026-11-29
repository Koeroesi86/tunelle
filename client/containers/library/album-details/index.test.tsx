import { describe, expect, it, vi } from 'vitest';
import View from '../../../components/library/album-details/AlbumDetails';
import { aTrack } from '../../../test/a-track';
import { propsOf, renderContainer } from '../../../test/render-container';
import Container from './index';

const { albumDetailsActions, albumCoverMenu, albumFooter, albumTrackActions } = vi.hoisted(() => ({
  albumDetailsActions: vi.fn(),
  albumCoverMenu: vi.fn(),
  albumFooter: vi.fn(),
  albumTrackActions: vi.fn(),
}));

vi.mock('../../../components/library/album-details/AlbumDetails', () => ({ default: vi.fn(() => null) }));
vi.mock('../item-actions', () => ({ albumDetailsActions, albumCoverMenu, albumFooter, albumTrackActions }));

describe('the container of AlbumDetails', () => {
  it('shows the selected album with the actions of an album', () => {
    renderContainer(<Container />);

    expect(propsOf(View)).toMatchObject({
      album: null,
      renderActions: albumDetailsActions,
      renderCoverMenu: albumCoverMenu,
      renderTrackActions: albumTrackActions,
      renderFooter: albumFooter,
    });
  });

  it('says that the tracks of the album could not be loaded', () => {
    const album = { id: 'al1', path: '/music/a', title: 'A', artist: 'B', year: '', cover: null, duration: null, tracks: [] };
    renderContainer(<Container />, (state) => ({ ...state, uiState: { ...state.uiState, selectedAlbum: album, selectedAlbumFailed: true } }));

    expect(propsOf(View)).toMatchObject({ album, failed: true });
  });

  it.each([
    { path: 'archive:gd77', loading: true, expected: true },
    { path: 'archive:gd77', loading: false, expected: false },
    { path: 'subsonic:5f6a1c1e-7d1c-4c3e-9d3b-2f7a7f0a1b11:al1', loading: true, expected: false },
  ])('says that it loads from the Archive: $expected for $path while loading is $loading', ({ path, loading, expected }) => {
    const album = { id: 'al1', path, title: 'A', artist: 'B', year: '', cover: null, duration: null, tracks: [] };
    renderContainer(<Container />, (state) => ({ ...state, uiState: { ...state.uiState, selectedAlbum: album, selectedAlbumLoading: loading } }));

    expect(propsOf(View).loadingFromArchive).toBe(expected);
  });

  it('plays and queues tracks and closes the album', () => {
    const tracks = [aTrack({ path: '/music/a.flac' })];
    const { sent } = renderContainer(<Container />);
    const { playTracks, addToQueue, close } = propsOf(View);

    playTracks(tracks);
    addToQueue(tracks, false);
    addToQueue(tracks, true);
    close();

    expect(sent()).toEqual([
      { type: 'PLAY_TRACKS', payload: { tracks } },
      { type: 'ADD_TO_QUEUE', payload: { tracks } },
      { type: 'PLAY_NEXT', payload: { tracks } },
      { type: 'SELECT_ALBUM', payload: { album: null } },
    ]);
  });
});
