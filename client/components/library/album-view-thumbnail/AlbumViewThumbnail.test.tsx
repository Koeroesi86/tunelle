import { describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { AlbumSummary } from '@shared/types/library';
import { expectNoViolations } from '../../../test/expect-no-violations';
import AlbumViewThumbnail from './AlbumViewThumbnail';

const album: AlbumSummary = {
  id: '/music/night - Night Shift',
  title: 'Night Shift',
  path: '/music/night',
  artist: 'The Velvet Engine',
  cover: null,
  duration: 2892,
  year: 2021,
  trackCount: 9,
  codec: 'FLAC',
  lossless: 1,
  bitDepth: 24,
  sampleRate: 96000,
};

const renderTile = (props: Partial<Parameters<typeof AlbumViewThumbnail>[0]> = {}) =>
  render(<AlbumViewThumbnail album={album} offlineFolders={[]} selectAlbum={vi.fn()} playAlbum={vi.fn()} {...props} />);

describe('AlbumViewThumbnail', () => {
  it('shows the buttons the slot gives on the cover, with the classes of the corners and the tab stop of the tile', () => {
    renderTile({
      tile: { 'data-tile-index': 0, tabIndex: -1 },
      renderActions: (shown, slot) => <i>{`actions ${shown.title} ${slot.favouriteClass.length > 0} ${slot.playlistClass.length > 0} ${slot.tabIndex}`}</i>,
    });

    expect(screen.getByText('actions Night Shift true true -1')).toBeTruthy();
  });

  it('has no buttons on the cover but play when it has no slot', () => {
    renderTile();

    expect(screen.getAllByRole('button').map((button) => button.getAttribute('aria-label') ?? button.textContent)).toEqual(['Play Night Shift', 'Night Shift']);
  });

  it('has no accessibility violation as a tile of the grid', async () => {
    const { container } = renderTile({ tile: { 'data-tile-index': 0, tabIndex: 0 } });

    await expectNoViolations(container);
  });

  it('says that it loads while its tracks are waited for, without a violation', async () => {
    const { container } = renderTile({ loading: true });
    const play = screen.getByRole('button', { name: 'Play Night Shift' });

    expect(screen.getByRole('status').textContent).toBe('Loading Night Shift…');
    expect(play.getAttribute('aria-busy')).toBe('true');
    expect(play.getAttribute('aria-disabled')).toBe('true');
    await expectNoViolations(container);
  });

  it('says nothing of loading otherwise', () => {
    renderTile();

    expect(screen.queryByRole('status')).toBeNull();
    expect(screen.getByRole('button', { name: 'Play Night Shift' }).getAttribute('aria-disabled')).not.toBe('true');
  });

  it('is a tile of the grid that opens on Enter, and its buttons are tab stops only on the tab stop tile', () => {
    const selectAlbum = vi.fn();
    renderTile({ selectAlbum, tile: { 'data-tile-index': 3, tabIndex: -1 } });
    const tile = screen.getByRole('group', { name: 'Night Shift' });

    expect(tile.tabIndex).toBe(-1);
    expect(screen.getByRole('button', { name: 'Play Night Shift' }).tabIndex).toBe(-1);

    fireEvent.keyDown(tile, { key: 'Enter' });
    fireEvent.keyDown(screen.getByRole('button', { name: 'Play Night Shift' }), { key: 'Enter' });
    expect(selectAlbum).toHaveBeenCalledTimes(1);
  });

  it('shows the title and the artist, then the year, the number of tracks and the length', () => {
    renderTile();

    expect(screen.getByText('Night Shift')).toBeTruthy();
    expect(screen.getByText('The Velvet Engine')).toBeTruthy();
    expect(screen.getByText('2021 · 9 tracks · 48:12')).toBeTruthy();
  });

  it('has the line without the tracks for a cover too narrow to hold them', () => {
    renderTile();

    expect(screen.getByText('2021 · 48:12')).toBeTruthy();
  });

  it('says one track in the singular and leaves out a year that is not known', () => {
    renderTile({ album: { ...album, year: '', trackCount: 1, duration: 61 } });

    expect(screen.getByText('1 track · 1:01')).toBeTruthy();
  });

  it('badges the format of the album', () => {
    renderTile();
    expect(screen.getByText('Hi-Res')).toBeTruthy();

    cleanup();
    renderTile({ album: { ...album, bitDepth: 16, sampleRate: 44100 } });
    expect(screen.getByText('FLAC')).toBeTruthy();
  });

  it('has no badge for an album whose format is not known', () => {
    const { container } = renderTile({ album: { ...album, codec: null } });

    expect(container.querySelector('[class*="format"]')).toBeNull();
  });

  it('opens the album on a click, and plays it on a double click', () => {
    const selectAlbum = vi.fn();
    const playAlbum = vi.fn();
    const { container } = renderTile({ selectAlbum, playAlbum });

    fireEvent.click(container.firstElementChild as Element);
    fireEvent.doubleClick(container.firstElementChild as Element);

    expect(selectAlbum).toHaveBeenCalledWith(album);
    expect(playAlbum).toHaveBeenCalledWith(album);
  });

  it('plays the album from the play button without opening it', () => {
    const selectAlbum = vi.fn();
    const playAlbum = vi.fn();
    renderTile({ selectAlbum, playAlbum });

    fireEvent.click(screen.getByRole('button', { name: 'Play Night Shift' }));

    expect(playAlbum).toHaveBeenCalledTimes(1);
    expect(selectAlbum).not.toHaveBeenCalled();
  });

  it('says that the folder cannot be reached for an album of an offline folder', () => {
    const { container } = renderTile({ offlineFolders: ['/music'] });

    expect((container.firstElementChild as HTMLElement).title).toMatch(/cannot be reached/);
  });

  it('gives the shadow the colour of the cover when it has one', () => {
    const { container, rerender } = render(
      <AlbumViewThumbnail album={{ ...album, accent: '#2878dc' }} offlineFolders={[]} selectAlbum={vi.fn()} playAlbum={vi.fn()} />
    );
    const frame = () => container.querySelector<HTMLElement>('.frame, [class*="frame"]');

    expect(frame()?.style.getPropertyValue('--tile-shadow')).toBe('#2878dc8c');

    rerender(<AlbumViewThumbnail album={album} offlineFolders={[]} selectAlbum={vi.fn()} playAlbum={vi.fn()} />);
    expect(frame()?.style.getPropertyValue('--tile-shadow')).toBe('');
  });
});
