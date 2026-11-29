import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import type { Track } from '@shared/types/library';
import FavouriteButton from '../ui/favourite-button';
import { albumFavourite, trackFavourite } from '../../domain/favourites';
import AddToPlaylist from './add-to-playlist';
import AlbumCoverMenu from './album-cover-menu';
import ArchiveCredit from './archive-credit';
import {
  albumCornerActions,
  albumCoverMenu,
  albumDetailsActions,
  albumFooter,
  albumTrackActions,
  serverAlbumActions,
  serverTrackActions,
  trackActions,
} from './item-actions';

vi.mock('../ui/favourite-button', () => ({ default: () => <div>favourite</div> }));
vi.mock('./add-to-playlist', () => ({ default: () => <div>playlist</div> }));
vi.mock('./album-cover-menu', () => ({ default: () => null }));
vi.mock('./archive-credit', () => ({ default: () => null }));
vi.mock('./add-to-queue', () => ({
  default: ({ next, getTracks }: { next?: boolean; getTracks: () => Promise<unknown> }) => {
    queued(getTracks);
    return <div>{next ? 'play next' : 'queue'}</div>;
  },
}));

const queued = vi.hoisted(() => vi.fn<(getTracks: () => Promise<unknown>) => void>());

const track = { path: 'source://plex/1', title: 'One' } as Track;
const slot = { heartClass: 'heart', actionClass: 'action' };

const album = { id: 'al1', path: '/music/Bach', title: 'Suites', artist: 'Bach', year: '', cover: null, duration: null, trackCount: 0, tracks: [] };

describe('the buttons of an album', () => {
  const favourite = albumFavourite(album);

  it('has the favourite and the playlist on its cover', () => {
    expect(albumCornerActions(album, { favouriteClass: 'heart', playlistClass: 'list', tabIndex: -1 })).toEqual(
      <>
        <FavouriteButton item={favourite} className="heart" tabIndex={-1} />
        <AddToPlaylist source={album} className="list" tabIndex={-1} />
      </>
    );
  });

  it('has them in its details too', () => {
    expect(albumDetailsActions(album, { favouriteClass: 'heart', playlistClass: 'list' })).toEqual(
      <>
        <FavouriteButton item={favourite} className="heart" />
        <AddToPlaylist source={album} className="list" />
      </>
    );
  });

  it('has the favourite only on the cover of an album of a server', () => {
    expect(serverAlbumActions(album, { favouriteClass: 'heart', playlistClass: 'list', tabIndex: -1 })).toEqual(
      <FavouriteButton item={favourite} className="heart" tabIndex={-1} />
    );
  });

  it('has the favourite only, and no cover menu, in the details of an album of a server', () => {
    const remote = { ...album, path: 'plex:5f6a1c1e-7d1c-4c3e-9d3b-2f7a7f0a1b11:al1' };

    render(<>{albumDetailsActions(remote, { favouriteClass: 'heart', playlistClass: 'list' })}</>);

    expect(screen.getByText('favourite')).toBeTruthy();
    expect(screen.queryByText('playlist')).toBeNull();
    expect(albumCoverMenu(remote)).toBe(false);
  });

  it('has a cover menu of its own, which another album does not take over', () => {
    expect(albumCoverMenu(album)).toEqual(<AlbumCoverMenu key="al1" path="/music/Bach" title="Suites" artist="Bach" />);
  });
});

describe('the queue buttons of a row', () => {
  it.each([trackActions, serverTrackActions])('queue the track of the row', async (actions) => {
    queued.mockClear();

    render(<>{actions(track, slot)}</>);

    await expect(Promise.all(queued.mock.calls.map(([getTracks]) => getTracks()))).resolves.toEqual([[track], [track]]);
  });
});

describe('the buttons of a row of tracks', () => {
  it('has the favourite, the playlist and the queue for a track of the library', () => {
    render(<>{trackActions(track, slot)}</>);

    expect(screen.getAllByText(/favourite|playlist|queue|play next/)).toHaveLength(4);
  });

  it('has the favourite and the queue for a track of a server, and no playlist as the library does not hold it', () => {
    render(<>{serverTrackActions(track, slot)}</>);

    expect(screen.getAllByText(/favourite|queue|play next/)).toHaveLength(3);
    expect(screen.queryByText('playlist')).toBeNull();
  });
});

describe('the page of an album', () => {
  it('has a like on each track of a source, whose tracks are listed nowhere else', () => {
    const remote = { ...track, path: 'archive:show:a.flac' };

    expect(albumTrackActions(remote, 'like')).toEqual(<FavouriteButton item={trackFavourite(remote)} className="like" />);
    expect(albumTrackActions({ ...track, path: '/music/a.flac' }, 'like')).toBe(false);
  });

  it('credits an item of the Internet Archive under its tracks, and no other album', () => {
    expect(albumFooter({ ...album, path: 'archive:show' })).toEqual(<ArchiveCredit key="archive:show" path="archive:show" />);
    expect(albumFooter(album)).toBe(false);
  });
});
