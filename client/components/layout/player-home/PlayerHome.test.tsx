import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import PlayerHome from './PlayerHome';
import type { NavigationSlot, TitleBarSlot } from './PlayerHome';

// the parts of the window are replaced: the test is about what the window does when the page is left
vi.mock('../../ui/confirm', () => ({
  default: ({ message, confirm, cancel }: { message: string | null; confirm: () => void; cancel: () => void }) =>
    message ? (
      <div role="dialog">
        {message}
        <button type="button" onClick={confirm}>
          confirm
        </button>
        <button type="button" onClick={cancel}>
          cancel
        </button>
      </div>
    ) : null,
}));
vi.mock('../audio-spectrum', () => ({ default: () => null }));

const slots = {
  renderTitleBar: ({ onMenu, menuOpen }: TitleBarSlot) =>
    onMenu ? (
      <button type="button" onClick={onMenu}>
        menu {String(menuOpen)}
      </button>
    ) : null,
  renderNavigation: ({ rail, onNavigate }: NavigationSlot) => (
    <button type="button" onClick={onNavigate}>
      navigation {String(rail)}
    </button>
  ),
  renderTabs: () => null,
  controls: null,
  overlays: null,
};

const pathForFile = ({ name }: File) => `/music/${name}`;
const window = (onUnload: () => void) => (
  <PlayerHome maximized={false} blurred={false} loaded folders={[]} addFiles={vi.fn()} pathForFile={pathForFile} onUnload={onUnload} {...slots} />
);

const dropped = (...names: string[]) =>
  Object.assign(
    names.map((name) => new File([''], name)),
    { item: () => null }
  ) as unknown as FileList;

describe('PlayerHome', () => {
  describe('files that are dropped on the window', () => {
    const drop = (folders: { path: string }[], files: FileList) => {
      const addFiles = vi.fn();
      let addDropped: (files: FileList) => void = () => {};
      render(
        <PlayerHome
          maximized={false}
          blurred={false}
          loaded
          folders={folders.map((folder) => ({ ...folder, lastModified: 0 }))}
          addFiles={addFiles}
          pathForFile={pathForFile}
          onUnload={vi.fn()}
          {...slots}
          renderTabs={(add) => {
            addDropped = add;
            return null;
          }}
        />
      );
      act(() => addDropped(files));
      return addFiles;
    };

    it('adds them at once when no folder of the library holds them', () => {
      const files = dropped('a.flac');

      expect(drop([{ path: '/other' }], files)).toHaveBeenCalledWith(files);
    });

    it('does nothing with a drop that holds no file', () => {
      expect(drop([{ path: '/music' }], dropped())).not.toHaveBeenCalled();
      expect(screen.queryByRole('dialog')).toBeNull();
    });

    it('asks first when a path of them is in a folder of the library, and adds them once confirmed', () => {
      const files = dropped('a.flac');
      const addFiles = drop([{ path: '/music' }], files);
      expect(addFiles).not.toHaveBeenCalled();
      expect(screen.getByRole('dialog').textContent).toContain('/music/a.flac');

      fireEvent.click(screen.getByRole('button', { name: 'confirm' }));

      expect(addFiles).toHaveBeenCalledWith(files);
      expect(screen.queryByRole('dialog')).toBeNull();
    });

    it('does not add them when the question is cancelled', () => {
      const addFiles = drop([{ path: '/music' }], dropped('a.flac'));

      fireEvent.click(screen.getByRole('button', { name: 'cancel' }));

      expect(addFiles).not.toHaveBeenCalled();
      expect(screen.queryByRole('dialog')).toBeNull();
    });

    it.each([
      ['lies in a folder of the library', '/music'],
      ['holds a folder of the library', '/music/a/b'],
      ['is a folder of the library with a slash at its end', '/music/a/'],
      ['lies in a folder that was picked with backslashes', '\\music'],
    ])('asks first when a path of them %s', (_name, path) => {
      expect(drop([{ path }], dropped('a'))).not.toHaveBeenCalled();
    });

    it.each(['/music/ab', '/mus'])('adds them at once beside the folder %s, whose name only starts the same', (path) => {
      const files = dropped('a');

      expect(drop([{ path }], files)).toHaveBeenCalledWith(files);
    });
  });

  it('has a skip link that moves the focus to the player controls', () => {
    const player = document.createElement('div');
    player.id = 'player-controls';
    player.tabIndex = -1;
    document.body.append(player);
    render(window(vi.fn()));

    fireEvent.click(screen.getByRole('button', { name: 'Skip to the player controls' }));

    expect(document.activeElement).toBe(player);
    player.remove();
  });

  it('saves the settings when the page is left, with the callback it has now, and no more once it is gone', () => {
    const first = vi.fn();
    const second = vi.fn();
    const { rerender, unmount } = render(window(first));

    rerender(window(second));
    globalThis.dispatchEvent(new Event('beforeunload'));
    unmount();
    globalThis.dispatchEvent(new Event('beforeunload'));

    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledTimes(1);
  });

  describe('by size', () => {
    const open = (width: number) => {
      vi.stubGlobal('innerWidth', width);
      return render(window(vi.fn()));
    };
    const root = (container: HTMLElement) => container.firstElementChild;

    afterEach(() => {
      vi.unstubAllGlobals();
    });

    it('has the sidebar in full when it is expanded', () => {
      const { container } = open(1400);

      expect(screen.getByText('navigation false')).toBeTruthy();
      expect(screen.queryByText(/^menu/)).toBeNull();
      expect(root(container)?.className).not.toMatch(/compact|medium/);
    });

    it('has a column of icons when it is medium', () => {
      const { container } = open(800);

      expect(screen.getByText('navigation true')).toBeTruthy();
      expect(screen.queryByText(/^menu/)).toBeNull();
      expect(root(container)?.className).toContain('medium');
    });

    it('has a drawer opened from the menu button when it is compact', () => {
      const { container } = open(400);
      expect(root(container)?.className).toContain('compact');
      expect(root(container)?.className).not.toContain('drawerOpen');

      fireEvent.click(screen.getByText('menu false'));

      expect(root(container)?.className).toContain('drawerOpen');
      expect(screen.getByText('menu true')).toBeTruthy();
    });

    it.each([
      ['the menu button again', () => fireEvent.click(screen.getByText('menu true'))],
      ['the scrim', () => fireEvent.click(screen.getByLabelText('Close the menu'))],
      ['Escape', () => fireEvent.keyDown(document.body, { key: 'Escape' })],
      ['an item of the navigation', () => fireEvent.click(screen.getByText('navigation false'))],
    ])('closes the drawer with %s', (_name, close) => {
      const { container } = open(400);
      fireEvent.click(screen.getByText('menu false'));

      close();

      expect(root(container)?.className).not.toContain('drawerOpen');
    });

    it('closes the drawer when the window grows to the medium size', () => {
      const { container } = open(400);
      fireEvent.click(screen.getByText('menu false'));

      vi.stubGlobal('innerWidth', 800);
      act(() => {
        globalThis.dispatchEvent(new Event('resize'));
      });

      expect(root(container)?.className).not.toContain('drawerOpen');
      expect(screen.queryByLabelText('Close the menu')).toBeNull();
    });
  });
});
