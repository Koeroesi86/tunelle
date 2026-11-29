import { describe, expect, it, vi } from 'vitest';
import View from '../../../components/pages/archive-library/ArchiveLibrary';
import SourceAlbums from '../../library/source-albums';
import { propsOf, renderContainer } from '../../../test/render-container';
import Container from './index';

vi.mock('../../../components/pages/archive-library/ArchiveLibrary', () => ({ default: vi.fn(() => null) }));
vi.mock('../../library/source-albums', () => ({ default: () => null }));

describe('the container of ArchiveLibrary', () => {
  it('passes the collection and what was answered, and lists the albums of a request', () => {
    const browsed = { key: { error: 'offline' } };
    renderContainer(<Container collection="publicDomain" />, (state) => ({ ...state, sources: { ...state.sources, browsed } }));
    const request = { what: 'archive', serverId: 'archive', collection: 'live', query: '', start: 0, size: 1 } as const;

    expect(propsOf(View).collection).toBe('publicDomain');
    expect(propsOf(View).browsed).toBe(browsed);
    expect(propsOf(View).renderAlbums(request)).toEqual(<SourceAlbums request={request} />);
  });
});
