import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import type { SourceBrowse } from '@shared/schemas/sources';
import { browseKey } from '../../../domain/source-library';
import ArchiveLibrary from './ArchiveLibrary';

const renderAlbums = vi.fn((_request: SourceBrowse) => <div>albums</div>);
const asked = () => renderAlbums.mock.lastCall?.[0];

describe('ArchiveLibrary', () => {
  afterEach(() => void vi.useRealTimers());

  it.each(['live', 'publicDomain'] as const)('searches the %s collection it is given, and has nothing to switch it', (collection) => {
    render(<ArchiveLibrary collection={collection} browsed={{}} renderAlbums={renderAlbums} />);

    expect(asked()).toMatchObject({ what: 'archive', serverId: 'archive', collection, query: '' });
    expect(screen.queryByRole('button', { name: /Live Music Archive|Public domain/ })).toBeNull();
  });

  it('searches for what was typed, trimmed and cut to what a request takes', () => {
    vi.useFakeTimers();
    render(<ArchiveLibrary collection="live" browsed={{}} renderAlbums={renderAlbums} />);

    fireEvent.change(screen.getByRole('searchbox', { name: 'Search the Internet Archive' }), { target: { value: ` ${'a'.repeat(250)}` } });
    act(() => void vi.advanceTimersByTime(400));

    expect(asked()).toMatchObject({ query: 'a'.repeat(200) });
  });

  it('says why the Archive could not be asked for the shown list', () => {
    const { rerender } = render(<ArchiveLibrary collection="live" browsed={{}} renderAlbums={renderAlbums} />);
    expect(screen.queryByRole('alert')).toBeNull();
    const first = { what: 'archive', serverId: 'archive', collection: 'live', query: '', start: 0, size: 100 } as const;

    rerender(<ArchiveLibrary collection="live" browsed={{ [browseKey(first)]: { error: 'offline' } }} renderAlbums={renderAlbums} />);

    expect(screen.getByRole('alert').textContent).toBe('The Internet Archive could not be asked: offline');
  });
});
