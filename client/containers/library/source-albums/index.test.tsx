import { describe, expect, it, vi } from 'vitest';
import type { SourceBrowse } from '@shared/schemas/sources';
import { listKey } from '../../../redux/sources/lists';
import { browseKey, pageRequest } from '../../../domain/source-library';
import { loadSourcePage, keepSourcePages } from '../source-list';
import View from '../../../components/library/album-view/AlbumView';
import { propsOf, renderContainer } from '../../../test/render-container';
import Container from './index';

const { loadPage, keepPages, openAlbum, playAlbum, unanswered } = vi.hoisted(() => ({
  openAlbum: vi.fn(),
  playAlbum: vi.fn(),
  loadPage: vi.fn(),
  keepPages: vi.fn(),
  unanswered: { total: undefined, pages: {}, stale: [] },
}));

vi.mock('../../../components/library/album-view/AlbumView', () => ({ default: vi.fn(() => null) }));
vi.mock('../source-album', () => ({ sourceAlbumActions: () => ({ openAlbum, playAlbum }) }));
vi.mock('../source-list', () => ({ pagesAhead: 2, unanswered, loadSourcePage: vi.fn(() => loadPage), keepSourcePages: vi.fn(() => keepPages) }));

describe('the container of SourceAlbums', () => {
  const search: SourceBrowse = { what: 'search', serverId: 'server', query: 'bach' };
  const artist: SourceBrowse = { what: 'albums', serverId: 'server', id: 'ar1' };

  it.each([
    { request: search, query: 'bach' },
    { request: artist, query: undefined },
    { request: { what: 'archive', serverId: 'archive', collection: 'live', query: '', start: 0, size: 1 } as SourceBrowse, query: undefined },
  ])('shows the list of a $request.what request, which marks the text "$query"', ({ request, query }) => {
    renderContainer(<Container request={request} toolbar="tools" />);

    expect(propsOf(View)).toMatchObject({
      albums: unanswered,
      search: query,
      sort: undefined,
      toolbar: 'tools',
      pagesAhead: 2,
      openAlbum,
      playAlbum,
    });
    expect(propsOf(View)).toMatchObject({ loadPage, keepPages });
  });

  const archive: SourceBrowse = { what: 'archive', serverId: 'archive', collection: 'live', query: '', start: 0, size: 1 };

  it.each([
    { when: 'before the Archive answers', request: archive, error: undefined, total: undefined, expected: true },
    { when: 'after the Archive answered', request: archive, error: undefined, total: 0, expected: false },
    { when: 'after the Archive failed', request: archive, error: 'no network', total: undefined, expected: false },
    { when: 'before a server answers', request: artist, error: undefined, total: undefined, expected: false },
  ])('says that it loads from the Archive: $expected $when', ({ request, error, total, expected }) => {
    renderContainer(<Container request={request} />, (state) => ({
      ...state,
      sources: {
        ...state.sources,
        browsed: error ? { [browseKey(pageRequest(request, 0))]: { error } } : {},
        lists: { ...state.sources.lists, albums: { [listKey(request)]: { total, pages: {}, stale: [] } } },
      },
    }));

    expect(propsOf(View).loadingFromArchive).toBe(expected);
  });

  it('shows what was fetched of its list, loads for its request and sets the size of the covers', () => {
    const albums = { total: 0, pages: {}, stale: [] };
    const { sent } = renderContainer(<Container request={artist} />, (state) => ({
      ...state,
      sources: { ...state.sources, lists: { ...state.sources.lists, albums: { [listKey(artist)]: albums } } },
    }));

    propsOf(View).setCoverSize(240);

    expect(propsOf(View).albums).toBe(albums);
    expect(loadSourcePage).toHaveBeenCalledWith(expect.any(Function), artist);
    expect(keepSourcePages).toHaveBeenCalledWith(expect.any(Function), artist);
    expect(sent()).toEqual([{ type: 'SET_COVER_SIZE', payload: { size: 240 } }]);
  });
});
