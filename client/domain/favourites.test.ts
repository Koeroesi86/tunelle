import { describe, expect, it } from 'vitest';
import type { Album, AlbumSummary, Track } from '@shared/types/library';
import type { RadioStation } from '@shared/types/radio';
import { albumFavourite, isFavourite, isFavourited, isSameFavourite, stationFavourite, trackFavourite } from './favourites';
import { toRadioTrack } from './radio-track';

const track: Track = {
  path: '/music/a.flac',
  artist: 'A',
  album: 'Album',
  title: 'One',
  year: 2020,
  track: 1,
  disk: 1,
  genre: '',
  picture: null,
  duration: 10,
};
const station: RadioStation = { uuid: 'abc', name: 'Jazz FM', country: 'Hungary', tags: ['jazz'], codec: 'MP3', bitrate: 128 };
const summary: AlbumSummary = { id: '/music - Album', title: 'Album', path: '/music', artist: 'A', cover: null, duration: 20, year: 2020, trackCount: 2 };

describe('favourite keys', () => {
  it('keys a track and an album of the Internet Archive by their paths, under its name, and can show them', () => {
    const served = { ...track, path: 'archive:gd77:t01.flac' };
    const item = { ...summary, path: 'archive:gd77' };

    expect(trackFavourite(served)).toEqual({ source: 'archive', kind: 'track', id: served.path, snapshot: served });
    expect(albumFavourite(item)).toEqual({ source: 'archive', kind: 'album', id: item.path, snapshot: item });
    expect([trackFavourite(served), albumFavourite(item)].every((favourite) => isFavourite({ ...favourite, addedAt: 1, available: true }))).toBe(true);
  });

  it('keys a track of the library by its path', () => {
    expect(trackFavourite(track)).toEqual({ source: 'local', kind: 'track', id: '/music/a.flac', snapshot: track });
  });

  it.each(['subsonic', 'jellyfin', 'plex'])('keys a track of a %s server by its path, under the source of the server, and can show it', (source) => {
    const served = { ...track, path: `${source}:5f6a1c1e-7d1c-4c3e-9d3b-2f7a7f0a1b11:42` };

    expect(trackFavourite(served)).toEqual({ source, kind: 'track', id: served.path, snapshot: served });
    expect(isFavourite({ ...trackFavourite(served), addedAt: 1, available: true })).toBe(true);
  });

  it.each(['subsonic', 'jellyfin', 'plex'])('keys an album of a %s server by its path, as its id is only one on that server, and can show it', (source) => {
    const served = { ...summary, id: '42', path: `${source}:5f6a1c1e-7d1c-4c3e-9d3b-2f7a7f0a1b11:42` };

    expect(albumFavourite(served)).toEqual({ source, kind: 'album', id: served.path, snapshot: served });
    expect(isFavourite({ ...albumFavourite(served), addedAt: 1, available: true })).toBe(true);
  });

  it('keys a radio track by the uuid of its station, with the station played last as the snapshot', () => {
    expect(trackFavourite(toRadioTrack(station), station)).toEqual(stationFavourite(station));
    expect(stationFavourite(station)).toMatchObject({ source: 'radio', kind: 'station', id: 'abc' });
  });

  it('falls back to what the radio track knows when another station was played last', () => {
    expect(trackFavourite(toRadioTrack(station), { ...station, uuid: 'other' })).toMatchObject({ id: 'abc', snapshot: { uuid: 'abc', name: 'Jazz FM' } });
  });

  it('keys an album by its id and snapshots it without the tracks', () => {
    const album: Album = { ...summary, tracks: [track, track] };
    const { trackCount: _trackCount, ...withoutCount } = summary;

    expect(albumFavourite(summary)).toEqual({ source: 'local', kind: 'album', id: '/music - Album', snapshot: summary });
    expect(albumFavourite(album).snapshot).toEqual({ ...withoutCount, trackCount: 2 });
  });

  it('tells the same favourite by source, kind and id', () => {
    const key = { source: 'local', kind: 'track', id: 'x' };

    expect(isSameFavourite(key, { ...key })).toBe(true);
    expect(
      [
        { ...key, source: 'drive:usb' },
        { ...key, kind: 'album' },
        { ...key, id: 'y' },
      ].some((other) => isSameFavourite(key, other))
    ).toBe(false);
  });

  it('finds a favourite in a list', () => {
    const favourites = [{ ...stationFavourite(station), addedAt: 1, available: true }];

    expect(isFavourited(favourites, { source: 'radio', kind: 'station', id: 'abc' })).toBe(true);
    expect(isFavourited(favourites, { source: 'local', kind: 'track', id: 'abc' })).toBe(false);
  });
});

describe('isFavourite', () => {
  const stored = { ...stationFavourite(station), addedAt: 1, available: true };

  it('accepts the favourites the player can show', () => {
    expect(
      [stored, { ...trackFavourite(track), addedAt: 1, available: false }, { ...albumFavourite(summary), addedAt: 1, available: true }].every(isFavourite)
    ).toBe(true);
  });

  it.each([
    ['another source', { ...stored, source: 'drive:usb' }],
    ['a snapshot without the station', { ...stored, snapshot: {} }],
    ['no snapshot', { ...stored, snapshot: null }],
    ['no availability', { ...stored, available: undefined }],
    ['no date', { ...stored, addedAt: 'now' }],
    ['text', 'favourite'],
    ['nothing', undefined],
  ])('refuses %s', (_name, value) => {
    expect(isFavourite(value)).toBe(false);
  });
});
