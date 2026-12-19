import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import type { Track } from '@shared/types/library';
import { expectNoViolations } from '../../../test/expect-no-violations';
import AddToPlaylist from './AddToPlaylist';

const track: Track = { path: '/music/a.flac', artist: '', album: '', title: 'A', year: '', track: '', disk: '', genre: '', picture: null, duration: 1 };
const playlists = [
  { id: 1, name: 'Road', entries: [] },
  { id: 2, name: 'Night', entries: [] },
];

describe('AddToPlaylist', () => {
  const renderButton = (add = vi.fn(), create = vi.fn(), onRowClick = vi.fn()) => {
    render(
      <div onClick={onRowClick}>
        <AddToPlaylist source={track} playlists={playlists} add={add} create={create} />
      </div>
    );
    return { add, create, onRowClick };
  };
  const open = () => fireEvent.click(screen.getByRole('button', { name: 'Add to a playlist' }));

  it('has no accessibility violation while it is open', async () => {
    renderButton();
    open();

    await expectNoViolations(screen.getByRole('dialog'));
  });

  it('is named with the title of its row', () => {
    render(<AddToPlaylist source={track} of="A" playlists={playlists} add={vi.fn()} create={vi.fn()} />);

    expect(screen.getByRole('button', { name: 'Add A to a playlist' })).toBeTruthy();
  });

  it('opens a dialog with the field of a new playlist, and a menu of the playlists in it', () => {
    renderButton();
    expect(screen.getByRole('button', { name: 'Add to a playlist' }).getAttribute('aria-haspopup')).toBe('dialog');

    open();

    const dialog = screen.getByRole('dialog', { name: 'Add to playlist' });
    expect(dialog.contains(screen.getByRole('textbox', { name: 'Playlist name' }))).toBe(true);
    expect(dialog.contains(screen.getByRole('menu', { name: 'Playlists' }))).toBe(true);
  });

  it('lists the playlists once it is opened', () => {
    renderButton();
    expect(screen.queryByRole('menu')).toBeNull();

    open();

    expect(screen.getAllByRole('menuitem').map((item) => item.textContent)).toEqual(['Road0', 'Night0']);
  });

  it('shows how many tracks a playlist has', () => {
    render(<AddToPlaylist source={track} playlists={[{ ...playlists[0], entries: [{ id: 1, track, available: true }] }]} add={vi.fn()} create={vi.fn()} />);
    open();

    expect(screen.getByRole('menuitem').textContent).toBe('Road1');
  });

  it('puts the focus on the first playlist, or on the name field when there is none', () => {
    const { unmount } = render(<AddToPlaylist source={track} playlists={playlists} add={vi.fn()} create={vi.fn()} />);
    open();
    expect(document.activeElement).toBe(screen.getAllByRole('menuitem')[0]);
    unmount();

    render(<AddToPlaylist source={track} playlists={[]} add={vi.fn()} create={vi.fn()} />);
    open();
    expect(document.activeElement).toBe(screen.getByLabelText('Playlist name'));
  });

  it('goes through the field and the playlists with the arrow keys, around the ends', () => {
    renderButton();
    open();
    const menu = screen.getByRole('menu');
    const focused = () => document.activeElement?.textContent || document.activeElement?.getAttribute('aria-label');

    expect(focused()).toBe('Road0');
    fireEvent.keyDown(menu, { key: 'ArrowDown' });
    expect(focused()).toBe('Night0');
    fireEvent.keyDown(menu, { key: 'ArrowDown' });
    expect(focused()).toBe('Playlist name');
    fireEvent.keyDown(menu, { key: 'ArrowUp' });
    expect(focused()).toBe('Night0');
  });

  it('gives the focus back to the button when it closes with the keyboard', () => {
    renderButton();
    open();

    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' });

    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Add to a playlist' }));
  });

  it('keeps Tab inside while it is open, so that a page behind it does not take the focus', () => {
    renderButton();
    open();
    screen.getByRole('menuitem', { name: /Night/ }).focus();

    fireEvent.keyDown(document, { key: 'Tab' });

    expect(document.activeElement).toBe(screen.getByRole('textbox', { name: 'Playlist name' }));
  });

  it('creates the playlist with Enter in the name field', () => {
    const { create } = renderButton();
    open();

    fireEvent.change(screen.getByLabelText('Playlist name'), { target: { value: 'Gym' } });
    fireEvent.submit(screen.getByLabelText('Playlist name'));

    expect(create).toHaveBeenCalledWith('Gym', track);
  });

  it('adds the track to the picked playlist and closes', () => {
    const { add } = renderButton();
    open();

    fireEvent.click(screen.getByRole('menuitem', { name: /Night/ }));

    expect(add).toHaveBeenCalledWith(2, track);
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('creates a playlist with the name that was typed, and not with an empty one', () => {
    const { create } = renderButton();
    open();

    expect((screen.getByRole('button', { name: 'Create' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('Playlist name'), { target: { value: '  Gym ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create' }));

    expect(create).toHaveBeenCalledWith('Gym', track);
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('closes on Escape and on a click outside', () => {
    renderButton();

    open();
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' });
    expect(screen.queryByRole('menu')).toBeNull();

    open();
    fireEvent.mouseDown(document.body);
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('does not pass its clicks to the row that holds it', () => {
    const { onRowClick } = renderButton();

    open();
    fireEvent.click(screen.getByRole('menuitem', { name: /Road/ }));

    expect(onRowClick).not.toHaveBeenCalled();
  });

  it('stays open for a pointer inside it', () => {
    renderButton();
    open();

    fireEvent.mouseDown(screen.getByRole('textbox', { name: 'Playlist name' }));

    expect(screen.getByRole('dialog')).toBeTruthy();
  });

  it('closes on a second press of its button', () => {
    renderButton();
    open();
    const button = screen.getByRole('button', { name: 'Add to a playlist' });

    fireEvent.mouseDown(button);
    fireEvent.click(button);

    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it.each(['blur', 'resize'])('closes on a %s of the window, as it is placed only once', (type) => {
    renderButton();
    open();

    fireEvent(window, new Event(type));

    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('creates no playlist when a name of spaces only is submitted, and stays open', () => {
    const { create } = renderButton();
    open();

    fireEvent.change(screen.getByLabelText('Playlist name'), { target: { value: '   ' } });
    fireEvent.submit(screen.getByLabelText('Playlist name'));

    expect(create).not.toHaveBeenCalled();
    expect(screen.getByRole('dialog')).toBeTruthy();
  });

  it('leaves the keys other than the arrows and Escape to the field', () => {
    renderButton();
    open();
    const input = screen.getByRole('textbox', { name: 'Playlist name' });
    input.focus();

    const notPrevented = fireEvent.keyDown(input, { key: 'Home' });

    expect(notPrevented).toBe(true);
    expect(document.activeElement).toBe(input);
  });

  it('does not pass a double click on its button or in it to the row that holds it', () => {
    const onRowDoubleClick = vi.fn();
    render(
      <div onDoubleClick={onRowDoubleClick}>
        <AddToPlaylist source={track} playlists={playlists} add={vi.fn()} create={vi.fn()} />
      </div>
    );

    fireEvent.doubleClick(screen.getByRole('button', { name: 'Add to a playlist' }));
    open();
    fireEvent.doubleClick(screen.getByRole('dialog'));

    expect(onRowDoubleClick).not.toHaveBeenCalled();
  });
});
