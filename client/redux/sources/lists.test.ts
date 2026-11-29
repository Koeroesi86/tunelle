import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SourceBrowse, SourceServerInfo } from '@shared/schemas/sources';
import { pageSize } from '../../constants/library';
import { listKey, markListsStale, noSourceLists, showList, storeAnswer } from './lists';
import type { SourceLists } from './lists';

const serverId = '5f6a1c1e-7d1c-4c3e-9d3b-2f7a7f0a1b11';
const servers: SourceServerInfo[] = [{ id: serverId, kind: 'jellyfin', name: 'Home', url: 'http://home', username: 'a', protected: true }];
const library = (start: number): SourceBrowse => ({ what: 'library', serverId, kind: 'albums', sort: 'recent', start, size: pageSize });
const album = (id: string) => ({ id, title: `Title ${id}`, artist: 'A', year: '2020' });
const albums = (count: number, from = 0) => Array.from({ length: count }, (_, index) => album(`a${from + index}`));

describe('the lists of a source', () => {
  it('has one key for every page of a library list and one for each other request', () => {
    expect(listKey(library(0))).toBe(listKey(library(pageSize)));
    expect(listKey({ what: 'albums', serverId, id: 'x' })).not.toBe(listKey({ what: 'albums', serverId, id: 'y' }));
  });

  it('puts a page with its total into the albums, as the tiles show them', () => {
    const lists = storeAnswer(noSourceLists, servers, library(0), { total: 250, items: albums(pageSize) });
    const cache = lists.albums[listKey(library(0))];

    expect(cache.total).toBe(250);
    expect(cache.pages[0]).toHaveLength(pageSize);
    expect(cache.pages[0][0]).toMatchObject({ id: 'a0', path: `jellyfin:${serverId}:a0`, title: 'Title a0' });
  });

  it('asks for one more item while a server that tells no total sends full pages, and ends the list at a short page', () => {
    const first = storeAnswer(noSourceLists, servers, library(0), { items: albums(pageSize) });
    expect(first.albums[listKey(library(0))].total).toBe(pageSize + 1);

    const last = storeAnswer(first, servers, library(pageSize), { items: albums(3, pageSize) });
    expect(last.albums[listKey(library(0))].total).toBe(pageSize + 3);
  });

  it('cuts an answer that is not in pages into the pages of the views', () => {
    const request: SourceBrowse = { what: 'albums', serverId, id: 'artist' };
    const cache = storeAnswer(noSourceLists, servers, request, albums(pageSize + 5)).albums[listKey(request)];

    expect(cache.total).toBe(pageSize + 5);
    expect(cache.pages[1]).toHaveLength(5);
  });

  it('keeps an empty answer as an empty list, which is not a list that is still loading', () => {
    const request: SourceBrowse = { what: 'search', serverId, query: 'none' };

    expect(storeAnswer(noSourceLists, servers, request, { artists: [], albums: [], tracks: [] }).tracks[listKey(request)]).toMatchObject({
      total: 0,
      pages: { 0: [] },
    });
  });

  it('fills the three lists from a search', () => {
    const request: SourceBrowse = { what: 'search', serverId, query: 'halo' };
    const lists = storeAnswer(noSourceLists, servers, request, { artists: [{ id: 'r1', name: 'Halo' }], albums: albums(2), tracks: [] });
    const key = listKey(request);

    expect([lists.artists[key].total, lists.albums[key].total, lists.tracks[key].total]).toEqual([1, 2, 0]);
  });

  it('ignores the answer of a server that is not known, and a request that failed', () => {
    expect(storeAnswer(noSourceLists, [], library(0), { items: albums(1) })).toBe(noSourceLists);
    expect(storeAnswer(noSourceLists, servers, library(0), undefined)).toBe(noSourceLists);
  });

  it('puts the items of the Internet Archive into the albums with their own paths, with no server', () => {
    const request: SourceBrowse = { what: 'archive', serverId: 'archive', collection: 'live', query: '', start: pageSize, size: pageSize };

    const cache = storeAnswer(noSourceLists, [], request, { total: 150, items: albums(2) }).albums[listKey(request)];

    expect(cache.total).toBe(150);
    expect(cache.pages[1][0]).toMatchObject({ id: 'a0', path: 'archive:a0' });
  });

  it('marks every page stale', () => {
    const lists = storeAnswer(noSourceLists, servers, library(0), { total: 3, items: albums(3) });

    expect(markListsStale(lists).albums[listKey(library(0))].stale).toEqual([0]);
  });
});

describe('the lists that are kept', () => {
  const hour = 60 * 60_000;
  const search = (query: string): SourceBrowse => ({ what: 'archive', serverId: 'archive', collection: 'live', query, start: 0, size: pageSize });
  const answered = (lists: SourceLists, request: SourceBrowse) => storeAnswer(lists, [], request, { total: 2 * pageSize, items: albums(pageSize) });
  const staleOf = (lists: SourceLists, request: SourceBrowse) => lists.albums[listKey(request)].stale;

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(0);
  });
  afterEach(() => void vi.useRealTimers());

  it('are as they are when shown again within an hour', () => {
    const lists = answered(noSourceLists, search('a'));
    vi.setSystemTime(hour - 1);

    expect(showList(lists, search('a'))).toBe(lists);
  });

  it('are out of date when shown after an hour, once', () => {
    const lists = answered(noSourceLists, search('a'));
    vi.setSystemTime(hour);

    const shown = showList(lists, search('a'));

    expect(staleOf(shown, search('a'))).toEqual([0]);
    expect(showList(shown, search('a'))).toBe(shown);
  });

  it('count their hour from the first page that arrived since they were out of date', () => {
    const lists = answered(noSourceLists, search('a'));
    vi.setSystemTime(hour);
    const again = answered(showList(lists, search('a')), search('a'));
    vi.setSystemTime(2 * hour - 1);

    expect(showList(again, search('a'))).toBe(again);
    vi.setSystemTime(2 * hour);
    expect(staleOf(showList(again, search('a')), search('a'))).toEqual([0]);
  });

  it('count their hour from the first page, also when more pages arrive', () => {
    const first = answered(noSourceLists, search('a'));
    vi.setSystemTime(hour - 1);
    const second = storeAnswer(
      first,
      [],
      { what: 'archive', serverId: 'archive', collection: 'live', query: 'a', start: pageSize, size: pageSize },
      { total: 2 * pageSize, items: albums(pageSize) }
    );
    vi.setSystemTime(hour);

    expect(staleOf(showList(second, search('a')), search('a'))).toEqual([0, 1]);
  });

  it('keep what they have when asking again fails', () => {
    const lists = answered(noSourceLists, search('a'));
    vi.setSystemTime(hour);
    const shown = showList(lists, search('a'));

    expect(storeAnswer(shown, [], search('a'), undefined)).toBe(shown);
  });

  it('are fifty at most, without the one that was shown the longest ago', () => {
    const fifty = Array.from({ length: 50 }, (_, index) => search(`q${index}`)).reduce(answered, noSourceLists);

    const lists = answered(showList(fifty, search('q0')), search('new'));

    expect(Object.keys(lists.albums)).toHaveLength(50);
    expect(lists.used).toHaveLength(50);
    expect(lists.albums[listKey(search('q1'))]).toBeUndefined();
    expect(lists.albums[listKey(search('q0'))]).toBeDefined();
  });

  it('are none for a request that nothing answered', () => {
    expect(showList(noSourceLists, search('a'))).toBe(noSourceLists);
  });
});
