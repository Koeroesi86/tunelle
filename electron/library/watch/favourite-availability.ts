import type { DatabaseSync as Database } from 'node:sqlite';
import type { FavouriteKey } from '@shared/types/favourites';
import type { RadioStation } from '@shared/types/radio';
import type { RadioBrowser } from '../../services/radio/radio-browser';
import type { Sources } from '../../services/sources/sources';
import { archiveItemOf, sourceKindSchema, sourcePathSchema } from '@shared/schemas/sources';
import { findTrackFormat, findTrackPath, getAlbumTracks } from '../../repositories/library-repository';
import { isRecord } from '@shared/utils/is-record';

/** What tells whether an item is available: where it comes from and what it looked like */
type Keyed = FavouriteKey & { snapshot: unknown };

interface AvailabilityContext {
  /** What the directory answered for the stations among the items */
  stations?: RadioStation[];
  database: Database;
  radio: Pick<RadioBrowser, 'findStations'>;
  sources: Pick<Sources, 'list'> & { archive: Pick<Sources['archive'], 'wasFoundGone'> };
}

/** The items of one source and kind that the source no longer has */
type MissingFinder = (favourites: Keyed[], context: AvailabilityContext) => Promise<Keyed[]>;

const hasTracks = async ({ snapshot }: Keyed, { database }: AvailabilityContext) =>
  isRecord(snapshot) && typeof snapshot.path === 'string' && typeof snapshot.title === 'string'
    ? (await getAlbumTracks(database, snapshot.path, snapshot.title)).length > 0
    : false;

const missingTracks: MissingFinder = async (favourites, { database }) =>
  (await Promise.all(favourites.map(async ({ id }) => (await findTrackPath(database, id)) === undefined))).flatMap((missing, index) =>
    missing ? [favourites[index]] : []
  );

const missingAlbums: MissingFinder = async (favourites, context) =>
  (await Promise.all(favourites.map((favourite) => hasTracks(favourite, context)))).flatMap((found, index) => (found ? [] : [favourites[index]]));

const isStation = ({ source, kind }: Keyed) => source === 'radio' && kind === 'station';

/** The stations the directory lists among the favourites, undefined when it does not answer */
const listStations = async (favourites: Keyed[], { radio }: AvailabilityContext) => {
  const uuids = favourites.filter(isStation).map(({ id }) => id);

  return uuids.length > 0 ? radio.findStations(uuids).catch(() => undefined) : undefined;
};

// a directory that does not answer says nothing about the stations, so none of them is reported missing
const missingStations: MissingFinder = async (favourites, { stations }) =>
  stations ? favourites.filter(({ id }) => !stations.some(({ uuid }) => uuid === id)) : [];

// the server is not asked for the song or album, so only the removal of the server is known without the network
const missingServerItems: MissingFinder = async (favourites, { sources }) => {
  const servers = new Set((await sources.list()).map(({ id }) => id));

  return favourites.filter(({ id }) => !servers.has(sourcePathSchema.safeParse(id).data?.serverId ?? ''));
};

// the Archive is not asked here, as it is paced: the page asks about its items, and what was found gone is missing
const missingArchiveItems: MissingFinder = async (favourites, { sources }) =>
  favourites.filter(({ id }) => sources.archive.wasFoundGone(archiveItemOf(id) ?? ''));

/** A new source is a new entry here; a favourite of a source that is not listed is taken as available, because nothing can tell */
const missingFinders: Record<string, MissingFinder> = {
  'local/track': missingTracks,
  'local/album': missingAlbums,
  'radio/station': missingStations,
  'archive/track': missingArchiveItems,
  'archive/album': missingArchiveItems,
  ...Object.fromEntries(sourceKindSchema.options.flatMap((source) => [`${source}/track`, `${source}/album`].map((type) => [type, missingServerItems]))),
};

const typeOf = ({ source, kind }: Keyed) => `${source}/${kind}`;

/** The snapshot with what is true now: the format the library reads of a track, and whether the directory finds a station broken */
const currentSnapshot = async (favourite: Keyed, { database, stations }: AvailabilityContext) => {
  const { source, kind, id, snapshot } = favourite;
  if (!isRecord(snapshot)) return snapshot;
  if (isStation(favourite)) return { ...snapshot, broken: stations?.find(({ uuid }) => uuid === id)?.broken };

  return source === 'local' && kind === 'track' ? { ...snapshot, ...(await findTrackFormat(database, id)) } : snapshot;
};

/** The favourites or the history items, each with whether its source still has it */
export const withAvailability = async <T extends Keyed>(favourites: T[], sources: AvailabilityContext) => {
  const context = { ...sources, stations: await listStations(favourites, sources) };
  const missing = (
    await Promise.all(
      [...new Set(favourites.map(typeOf))].map(
        (type) =>
          missingFinders[type]?.(
            favourites.filter((favourite) => typeOf(favourite) === type),
            context
          ) ?? []
      )
    )
  ).flat();

  return Promise.all(
    favourites.map(async (favourite) => ({
      ...favourite,
      snapshot: await currentSnapshot(favourite, context),
      available: !missing.includes(favourite),
    }))
  );
};
