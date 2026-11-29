import { describe, expect, it } from 'vitest';
import { withAvailability } from './favourite-availability';
import { fakeDatabase } from '../../test-fake-database';

const serverId = '5f6a1c1e-7d1c-4c3e-9d3b-2f7a7f0a1b11';
const server = { id: serverId, kind: 'plex' as const, name: 'Home', url: 'https://plex.local', username: 'me', protected: true };

const favourite = (source: string, kind: string, id: string) => ({ source, kind, id, snapshot: { title: 'One' } });

describe('the availability of a favourite of a server', () => {
  it.each(['subsonic', 'jellyfin', 'plex'].flatMap((source) => ['track', 'album'].map((kind) => [kind, source])))(
    'has the %s while the %s server is set up and not once it is removed',
    async (kind, source) => {
      const favourites = [favourite(source, kind, `${source}:${serverId}:42`), favourite(source, kind, `${source}:00000000-0000-4000-8000-000000000000:42`)];

      const result = await withAvailability(favourites, {
        database: fakeDatabase(),
        radio: { findStations: async () => [] },
        sources: { list: async () => [server], archive: { wasFoundGone: () => false } },
      });

      expect(result).toEqual([
        { ...favourites[0], available: true },
        { ...favourites[1], available: false },
      ]);
    }
  );
});

describe('the availability of a favourite of the Internet Archive', () => {
  it.each([
    ['track', 'archive:gone:a.flac', 'archive:there:a.flac'],
    ['album', 'archive:gone', 'archive:there'],
  ])('is lost for the %s of an item that was found gone', async (kind, gone, there) => {
    const favourites = [favourite('archive', kind, gone), favourite('archive', kind, there)];

    const result = await withAvailability(favourites, {
      database: fakeDatabase(),
      radio: { findStations: async () => [] },
      sources: { list: async () => [], archive: { wasFoundGone: (identifier) => identifier === 'gone' } },
    });

    expect(result.map(({ available }) => available)).toEqual([false, true]);
  });
});
