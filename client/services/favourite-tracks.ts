import type { Track } from '@shared/types/library';
import type { GetFavouriteTracks, Playable } from '../domain/favourite-tracks';
import { toRadioTrack } from '../domain/radio-track';
import { fetchAlbum } from './library-api';

const tracksOf = (favourite: Playable): Promise<Track[]> => {
  if (!favourite.available) return Promise.resolve([]);

  switch (favourite.kind) {
    case 'track':
      return Promise.resolve([favourite.snapshot]);
    case 'album':
      return fetchAlbum(favourite.snapshot).then(({ tracks }) => tracks);
    default:
      return Promise.resolve([toRadioTrack(favourite.snapshot)]);
  }
};

/** The tracks of the favourites in their order, the ones that are not available are left out */
export const getFavouriteTracks: GetFavouriteTracks = async (favourites) => {
  const answers = await Promise.allSettled(favourites.map((favourite) => tracksOf(favourite)));
  const tracks = answers.flatMap((answer) => (answer.status === 'fulfilled' ? answer.value : []));
  const failed = answers.find((answer) => answer.status === 'rejected');
  // a server that does not answer leaves out its albums only; with nothing to play, the failure is told
  if (failed && tracks.length === 0) throw failed.reason;

  return tracks;
};
