import type { Favourite, FavouriteKey, NewFavourite } from '@shared/types/favourites';
import type { Album, AlbumSummary, Track } from '@shared/types/library';
import type { RadioStation } from '@shared/types/radio';
import { radioUuidOf } from './radio-track';
import { sourcePathSchema } from '@shared/schemas/sources';
import { trackLabel } from '../utils/track-label';
import { z } from 'zod';

const text = z.string();

// what the player can show of each kind of favourite, a favourite of another source (saved by a newer version) is left out
const showableSchema = z.discriminatedUnion('type', [
  z.looseObject({
    type: z.literal(['local/track', 'subsonic/track', 'jellyfin/track', 'plex/track', 'archive/track']),
    snapshot: z.looseObject({ path: text }),
  }),
  z.looseObject({
    type: z.literal(['local/album', 'subsonic/album', 'jellyfin/album', 'plex/album', 'archive/album']),
    snapshot: z.looseObject({ id: text, path: text, title: text }),
  }),
  z.looseObject({ type: z.literal('radio/station'), snapshot: z.looseObject({ uuid: text, name: text }) }),
]);

const itemSchema = z.looseObject({ source: text, kind: text, id: text, available: z.boolean() });

/** An item the player knows how to show, a favourite or an item of the history, of a source this version knows */
export const isShowable = (value: unknown): value is Record<string, unknown> => {
  const item = itemSchema.safeParse(value);

  return item.success && showableSchema.safeParse({ ...item.data, type: `${item.data.source}/${item.data.kind}` }).success;
};

export const isFavourite = (value: unknown): value is Favourite => isShowable(value) && typeof value.addedAt === 'number';

export const isSameFavourite = (a: FavouriteKey, b: FavouriteKey) => a.source === b.source && a.kind === b.kind && a.id === b.id;

export const isFavourited = (favourites: Favourite[], key: FavouriteKey) => favourites.some((favourite) => isSameFavourite(favourite, key));

export const stationFavourite = (station: RadioStation): NewFavourite => ({ source: 'radio', kind: 'station', id: station.uuid, snapshot: station });

/** What names an item in the buttons of its row */
export const rowLabelOf = (item: NewFavourite) => (item.kind === 'station' ? item.snapshot.name : trackLabel(item.snapshot));

/** The source of what a path names: a server of the user, a service, or the library */
const sourceOfPath = (path: string) => sourcePathSchema.safeParse(path).data?.source ?? 'local';

/** An album of a server is named by its path, as its id is only one on that server */
export const albumFavourite = (album: AlbumSummary | Album): NewFavourite => {
  const { id, title, path, artist, cover, duration, year } = album;

  const source = sourceOfPath(path);

  return {
    source,
    kind: 'album',
    id: source === 'local' ? id : path,
    snapshot: { id, title, path, artist, cover, duration, year, trackCount: 'tracks' in album ? album.tracks.length : album.trackCount },
  };
};

/** The station a radio track plays: the one played last, or what the track knows of it */
const stationOfTrack = (track: Track, uuid: string, playing?: RadioStation): RadioStation =>
  playing?.uuid === uuid ? playing : { uuid, name: track.title, country: '', tags: [], codec: '', bitrate: 0 };

/** The favourite of a track the player plays: a radio station, a track of a server or one of the library */
export const trackFavourite = (track: Track, playing?: RadioStation): NewFavourite => {
  const uuid = radioUuidOf(track.path);

  if (uuid) return stationFavourite(stationOfTrack(track, uuid, playing));

  return { source: sourceOfPath(track.path), kind: 'track', id: track.path, snapshot: track };
};
