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

describe('the availability of a favourite station', () => {
  const stations = [favourite('radio', 'station', 'fine'), favourite('radio', 'station', 'down'), favourite('radio', 'station', 'gone')];
  const station = { name: 'Jazz', country: '', tags: [], codec: 'MP3', bitrate: 128, plays: undefined, hasLogo: false, broken: undefined };
  const check = (findStations: () => Promise<(Omit<typeof station, 'broken'> & { uuid: string; broken: true | undefined })[]>) =>
    withAvailability(stations, {
      database: fakeDatabase(),
      radio: { findStations },
      sources: { list: async () => [], archive: { wasFoundGone: () => false } },
    });

  it('is kept for a broken one, which is told apart from one that is not listed', async () => {
    const result = await check(async () => [
      { ...station, uuid: 'fine' },
      { ...station, uuid: 'down', broken: true as const },
    ]);

    expect(result.map(({ available, snapshot }) => [available, snapshot])).toEqual([
      [true, { title: 'One', broken: undefined }],
      [true, { title: 'One', broken: true }],
      [false, { title: 'One', broken: undefined }],
    ]);
  });

  it('says nothing about them when the directory does not answer', async () => {
    const result = await check(() => Promise.reject(new Error('offline')));

    expect(result.every(({ available, snapshot }) => available && !('broken' in snapshot && snapshot.broken))).toBe(true);
  });
});
