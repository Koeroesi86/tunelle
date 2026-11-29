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
    expect(screen.queryByRole('button', { name: /Live music|Public domain/ })).toBeNull();
  });

  it('searches for what was typed, trimmed and cut to what a request takes', () => {
    vi.useFakeTimers();
    render(<ArchiveLibrary collection="live" browsed={{}} renderAlbums={renderAlbums} />);

    fireEvent.change(screen.getByRole('searchbox', { name: 'Search the Internet Archive' }), { target: { value: ` ${'a'.repeat(250)}` } });
    act(() => void vi.advanceTimersByTime(400));

    expect(asked()).toMatchObject({ query: 'a'.repeat(200) });
  });

  const orderChip = () => screen.getByRole('button', { name: /^Sort/ });
  const pickOrder = (name: string) => {
    fireEvent.click(orderChip());
    fireEvent.click(screen.getByRole('menuitemradio', { name }));
  };
  const orders = () => {
    fireEvent.click(orderChip());
    return screen.getAllByRole('menuitemradio').map((item) => item.textContent);
  };

  it('names its own order by whether there is a search', () => {
    vi.useFakeTimers();
    render(<ArchiveLibrary collection="live" browsed={{}} renderAlbums={renderAlbums} />);
    expect(orderChip().textContent).toBe('SortMost downloaded');

    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'dead' } });
    act(() => void vi.advanceTimersByTime(400));

    expect(orderChip().textContent).toBe('SortBest match');
    expect(asked()).not.toHaveProperty('sort', expect.anything());
  });

  it('keeps the name of the most downloaded order for a search without a word', () => {
    vi.useFakeTimers();
    render(<ArchiveLibrary collection="live" browsed={{}} renderAlbums={renderAlbums} />);

    fireEvent.change(screen.getByRole('searchbox'), { target: { value: '!!!' } });
    act(() => void vi.advanceTimersByTime(400));

    expect(asked()).toMatchObject({ query: '!!!' });
    expect(orderChip().textContent).toBe('SortMost downloaded');
  });

  it.each([
    ['live', ['Most downloaded', 'Popular this week', 'Recently added', 'Newest shows', 'Oldest shows']],
    ['publicDomain', ['Most downloaded', 'Popular this week', 'Recently added']],
  ] as const)('offers the orders of the %s collection', (collection, offered) => {
    render(<ArchiveLibrary collection={collection} browsed={{}} renderAlbums={renderAlbums} />);

    expect(orders()).toEqual(offered);
  });

  it.each([
    ['Popular this week', 'week'],
    ['Recently added', 'added'],
    ['Newest shows', 'newest'],
    ['Oldest shows', 'oldest'],
  ])('asks for the order %s, until the default is picked again', (name, sort) => {
    render(<ArchiveLibrary collection="live" browsed={{}} renderAlbums={renderAlbums} />);

    pickOrder(name);
    expect(asked()).toMatchObject({ sort });

    pickOrder('Most downloaded');
    expect(asked()).not.toHaveProperty('sort', expect.anything());
  });

  it('asks for lossless items only while its button is pressed', () => {
    render(<ArchiveLibrary collection="publicDomain" browsed={{}} renderAlbums={renderAlbums} />);
    const toggle = screen.getByRole('button', { name: 'Lossless only', pressed: false });

    fireEvent.click(toggle);
    expect(toggle.getAttribute('aria-pressed')).toBe('true');
    expect(asked()).toMatchObject({ lossless: true });

    fireEvent.click(toggle);
    expect(asked()).not.toHaveProperty('lossless', expect.anything());
  });

  it('limits the live shows to a decade, until all years are picked again', () => {
    render(<ArchiveLibrary collection="live" browsed={{}} renderAlbums={renderAlbums} />);
    const decades = screen.getByRole('combobox', { name: 'Decade' });

    fireEvent.change(decades, { target: { value: '1990' } });
    expect(asked()).toMatchObject({ decade: 1990 });

    fireEvent.change(decades, { target: { value: '' } });
    expect(asked()).not.toHaveProperty('decade', expect.anything());
  });

  it('has no decade to pick for the public domain', () => {
    render(<ArchiveLibrary collection="publicDomain" browsed={{}} renderAlbums={renderAlbums} />);

    expect(screen.queryByRole('combobox')).toBeNull();
  });

  it('says why the Archive could not be asked for the shown list', () => {
    const { rerender } = render(<ArchiveLibrary collection="live" browsed={{}} renderAlbums={renderAlbums} />);
    expect(screen.queryByRole('alert')).toBeNull();
    const first = { what: 'archive', serverId: 'archive', collection: 'live', query: '', start: 0, size: 100 } as const;

    rerender(<ArchiveLibrary collection="live" browsed={{ [browseKey(first)]: { error: 'offline' } }} renderAlbums={renderAlbums} />);

    expect(screen.getByRole('alert').textContent).toBe('The Internet Archive could not be asked: offline');
  });
});
