import type { ReactNode } from 'react';
import type { Album, AlbumSummary, Track } from '@shared/types/library';
import { albumFavourite, trackFavourite } from '../../domain/favourites';
import type { AlbumDetailsActionSlot } from '../../components/library/album-details/AlbumDetails';
import type { AlbumActionSlot } from '../../components/library/album-view-thumbnail/AlbumViewThumbnail';
import type { TrackActionSlot } from '../../components/library/track-view-item/TrackViewItem';
import FavouriteButton from '../ui/favourite-button';
import AddToPlaylist from './add-to-playlist';
import { trackLabel } from '../../utils/track-label';
import { isSourcePath } from '../../domain/source-track';
import { sourcePathSchema } from '@shared/schemas/sources';
import ArchiveCredit from './archive-credit';
import AddToQueue from './add-to-queue';
import AlbumCoverMenu from './album-cover-menu';

/** The buttons the library views take as slots: they are module functions, so the rows that are memoized do not render again for them */
export const albumCornerActions = (album: AlbumSummary, { favouriteClass, playlistClass, tabIndex }: AlbumActionSlot): ReactNode => (
  <>
    <FavouriteButton item={albumFavourite(album)} className={favouriteClass} tabIndex={tabIndex} />
    <AddToPlaylist source={album} className={playlistClass} tabIndex={tabIndex} />
  </>
);

/** An album of a server can only be liked: a playlist takes the tracks of the library */
export const serverAlbumActions = (album: AlbumSummary, { favouriteClass, tabIndex }: AlbumActionSlot): ReactNode => (
  <FavouriteButton item={albumFavourite(album)} className={favouriteClass} tabIndex={tabIndex} />
);

export const trackActions = (track: Track, { heartClass, actionClass }: TrackActionSlot): ReactNode => (
  <>
    <FavouriteButton item={trackFavourite(track)} className={heartClass} />
    <AddToPlaylist source={track} of={trackLabel(track)} className={actionClass} />
    <AddToQueue getTracks={() => Promise.resolve([track])} of={trackLabel(track)} className={actionClass} />
    <AddToQueue next getTracks={() => Promise.resolve([track])} of={trackLabel(track)} className={actionClass} />
  </>
);

/** A track of a server is not in the library: a playlist entry of it would be reported missing, so it can only be liked and queued */
export const serverTrackActions = (track: Track, { heartClass, actionClass }: TrackActionSlot): ReactNode => (
  <>
    <FavouriteButton item={trackFavourite(track)} className={heartClass} />
    <AddToQueue getTracks={() => Promise.resolve([track])} of={trackLabel(track)} className={actionClass} />
    <AddToQueue next getTracks={() => Promise.resolve([track])} of={trackLabel(track)} className={actionClass} />
  </>
);

/** An album of a server is not in the library: no playlist takes it and its cover is the server's */
export const albumDetailsActions = (album: Album, { favouriteClass, playlistClass }: AlbumDetailsActionSlot): ReactNode => (
  <>
    <FavouriteButton item={albumFavourite(album)} className={favouriteClass} />
    {!isSourcePath(album.path) && <AddToPlaylist source={album} className={playlistClass} />}
  </>
);

/** Another album starts with its own text and results */
export const albumCoverMenu = (album: Album): ReactNode =>
  !isSourcePath(album.path) && <AlbumCoverMenu key={album.id} path={album.path} title={album.title} artist={album.artist} />;

/** A track of a source can be liked on the page of its album, which is the only list of them that the Internet Archive has */
export const albumTrackActions = (track: Track, className: string): ReactNode =>
  isSourcePath(track.path) && <FavouriteButton item={trackFavourite(track)} className={className} />;

/** An item of the Internet Archive is credited under its tracks */
export const albumFooter = (album: Album): ReactNode =>
  sourcePathSchema.safeParse(album.path).data?.source === 'archive' && <ArchiveCredit key={album.path} path={album.path} />;
