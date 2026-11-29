import { describe, expect, it } from 'vitest';
import { withAvailability } from './favourite-availability';
import { fakeDatabase } from '../../test-fake-database';

const serverId = '5f6a1c1e-7d1c-4c3e-9d3b-2f7a7f0a1b11';
const server = { id: serverId, kind: 'plex' as const, name: 'Home', url: 'https://plex.local', username: 'me', protected: true };

const favourite = (source: string, id: string) => ({ source, kind: 'track', id, snapshot: { title: 'One' } });

describe('the availability of a favourite of a server track', () => {
  it.each(['subsonic', 'jellyfin', 'plex'])('is there while the %s server is set up and gone once it is removed', async (source) => {
    const favourites = [favourite(source, `${source}:${serverId}:42`), favourite(source, `${source}:00000000-0000-4000-8000-000000000000:42`)];

    const result = await withAvailability(favourites, {
      database: fakeDatabase(),
      radio: { findStations: async () => [] },
      sources: { list: async () => [server] },
    });

    expect(result).toEqual([
      { ...favourites[0], available: true },
      { ...favourites[1], available: false },
    ]);
  });
});
