import type { AlbumSummary, GroupSummary, Track } from '@shared/types/library';
import type { LibraryKind, SourceAlbum, SourceArtist, SourceBrowse, SourceBrowseResult, SourceSearchResult, SourceServerInfo } from '@shared/schemas/sources';
import { pageSize } from '../../constants/library';
import { pageRequest, toAlbumSummary, toGroupSummary } from '../../domain/source-library';
import { createPageCache, markStale, storePage } from '../../domain/page-cache';
import type { PageCache } from '../../domain/page-cache';

/** What the servers answered as the lists the library views show, by the request of the list */
export interface SourceLists {
  albums: Record<string, PageCache<AlbumSummary>>;
  artists: Record<string, PageCache<GroupSummary>>;
  tracks: Record<string, PageCache<Track>>;
  /** Each list that is kept, the one used last at the end, with the time that the oldest of its fresh pages arrived */
  used: { key: string; since: number }[];
}

export const noSourceLists: SourceLists = { albums: {}, artists: {}, tracks: {}, used: [] };

/** How long a list is shown without asking for it again. See docs/app/internet-archive.md */
const listExpiry = 60 * 60_000;
const maxLists = 50;

/** The key of a list: the pages of a library list are one list, so it is the request of its first page */
export const listKey = (request: SourceBrowse) => JSON.stringify(pageRequest(request, 0));

const isObject = (result: unknown): result is object => typeof result === 'object' && result !== null && !Array.isArray(result);
const isSearch = (result: unknown): result is SourceSearchResult => isObject(result) && 'artists' in result;
const itemsOf = (result: SourceBrowseResult | undefined): unknown[] => {
  if (Array.isArray(result)) return result;
  return isObject(result) && 'items' in result ? result.items : [];
};

const isAlbum = (item: unknown): item is SourceAlbum => isObject(item) && 'id' in item && 'title' in item;
const isArtist = (item: unknown): item is SourceArtist => isObject(item) && 'name' in item && !('path' in item);
const isTrack = (item: unknown): item is Track => isObject(item) && 'path' in item;

/** A server that tells no total has more while the page is full: the list is one item longer than what is fetched, which asks for the next page */
const totalOf = (request: SourceBrowse, result: SourceBrowseResult | undefined, count: number) => {
  const start = 'start' in request ? request.start : 0;
  if (isObject(result) && 'total' in result && typeof result.total === 'number') return result.total;
  return start + count + ('start' in request && count >= pageSize ? 1 : 0);
};

const storeList = <T>(lists: Record<string, PageCache<T>>, key: string, request: SourceBrowse, items: T[], total: number) => {
  const first = 'start' in request ? request.start / pageSize : 0;
  // a list that is not in pages is one answer, cut into the pages of the views
  const pages =
    'start' in request ? [items] : Array.from({ length: Math.ceil(items.length / pageSize) }, (_, page) => items.slice(page * pageSize, (page + 1) * pageSize));

  return {
    ...lists,
    [key]: (pages.length ? pages : [[]]).reduce((cache, page, offset) => storePage(cache, first + offset, page, total), lists[key] ?? createPageCache<T>()),
  };
};

/** The kinds of list a request fills: a search fills all, and the others the one of their answer */
const kindsOf = (request: SourceBrowse): LibraryKind[] => {
  if (request.what === 'library') return [request.kind];
  if (request.what === 'search') return ['albums', 'artists', 'tracks'];
  if (request.what === 'archive') return ['albums'];
  return [request.what];
};

const hasFreshPage = ({ albums, artists, tracks }: SourceLists, key: string) =>
  [albums[key], artists[key], tracks[key]].some((cache) => cache && Object.keys(cache.pages).length > cache.stale.length);

const without = <T>(lists: Record<string, PageCache<T>>, keys: string[]) => Object.fromEntries(Object.entries(lists).filter(([key]) => !keys.includes(key)));

/** The list becomes the one used last; past the limit the one used the longest ago is removed */
const touch = (lists: SourceLists, key: string, since: number): SourceLists => {
  const used = [...lists.used.filter((list) => list.key !== key), { key, since }];
  const removed = used.slice(0, Math.max(used.length - maxLists, 0)).map((list) => list.key);

  return {
    albums: without(lists.albums, removed),
    artists: without(lists.artists, removed),
    tracks: without(lists.tracks, removed),
    used: used.slice(removed.length),
  };
};

const staleOne = <T>(lists: Record<string, PageCache<T>>, key: string) => (lists[key] ? { ...lists, [key]: markStale(lists[key]) } : lists);

/** A view shows the list: it is the one used last, and one that expired is out of date. The same lists when nothing changes, as the view asks again for new ones */
export const showList = (lists: SourceLists, request: SourceBrowse): SourceLists => {
  const key = listKey(request);
  const list = lists.used.find((used) => used.key === key);
  if (!list) return lists;

  const expired = Date.now() - list.since >= listExpiry && hasFreshPage(lists, key);
  if (!expired && lists.used.at(-1) === list) return lists;

  const marked = expired
    ? { ...lists, albums: staleOne(lists.albums, key), artists: staleOne(lists.artists, key), tracks: staleOne(lists.tracks, key) }
    : lists;
  return touch(marked, key, list.since);
};

/** The answer of a request put into the lists of its kind */
export const storeAnswer = (lists: SourceLists, servers: SourceServerInfo[], request: SourceBrowse, result: SourceBrowseResult | undefined): SourceLists => {
  const kind = request.what === 'archive' ? request.serverId : servers.find(({ id }) => id === request.serverId)?.kind;
  if (!kind || !result) return lists;

  const key = listKey(request);
  const kinds = kindsOf(request);
  const found = isSearch(result) ? result : undefined;
  const items = found ? [] : itemsOf(result);
  const artists = (found?.artists ?? items.filter(isArtist)).map((artist) => toGroupSummary(kind, request.serverId, artist));
  const albums = (found?.albums ?? items.filter(isAlbum)).map((album) => toAlbumSummary(kind, request.serverId, album));
  const tracks = found?.tracks ?? items.filter(isTrack);
  const total = (count: number) => (found ? count : totalOf(request, result, items.length));

  const known = lists.used.find((used) => used.key === key);
  const since = known && hasFreshPage(lists, key) ? known.since : Date.now();
  const stored = {
    ...lists,
    albums: kinds.includes('albums') ? storeList(lists.albums, key, request, albums, total(albums.length)) : lists.albums,
    artists: kinds.includes('artists') ? storeList(lists.artists, key, request, artists, total(artists.length)) : lists.artists,
    tracks: kinds.includes('tracks') ? storeList(lists.tracks, key, request, tracks, total(tracks.length)) : lists.tracks,
  };
  return touch(stored, key, since);
};

const staleAll = <T>(lists: Record<string, PageCache<T>>) => Object.fromEntries(Object.entries(lists).map(([key, cache]) => [key, markStale(cache)]));

/** Every list is out of date, its pages are fetched again when a view needs them */
export const markListsStale = (lists: SourceLists): SourceLists => ({
  ...lists,
  albums: staleAll(lists.albums),
  artists: staleAll(lists.artists),
  tracks: staleAll(lists.tracks),
});
