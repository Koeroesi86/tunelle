import { describe, expect, it, vi } from 'vitest';
import type { BrowserWindow } from 'electron';
import { toggleMaximize, watchMaximize } from './window-maximize';

const createWindow = () => {
  const listeners = new Map<string, () => void>();
  const window = {
    on: (event: string, listener: () => void) => listeners.set(event, listener),
    maximize: vi.fn(),
    unmaximize: vi.fn(),
    webContents: { send: vi.fn() },
  };

  return { window, emit: (event: string) => listeners.get(event)?.(), asBrowserWindow: window as unknown as BrowserWindow };
};

describe('the maximize of a window', () => {
  it('tells the page when the window is maximized, and restores it on the next ask', () => {
    const { window, emit, asBrowserWindow } = createWindow();
    watchMaximize(asBrowserWindow);

    emit('maximize');
    toggleMaximize(asBrowserWindow);
    emit('unmaximize');
    toggleMaximize(asBrowserWindow);

    expect(window.webContents.send.mock.calls).toEqual([
      ['MAXIMIZED_APP', { maximized: true }],
      ['MAXIMIZED_APP', { maximized: false }],
    ]);
    expect(window.unmaximize).toHaveBeenCalledTimes(1);
    expect(window.maximize).toHaveBeenCalledTimes(1);
  });

  it('keeps each window apart, so one opened after a maximized one was closed is not taken for maximized', () => {
    const first = createWindow();
    const second = createWindow();
    watchMaximize(first.asBrowserWindow);
    watchMaximize(second.asBrowserWindow);
    first.emit('maximize');

    toggleMaximize(second.asBrowserWindow);

    expect(second.window.maximize).toHaveBeenCalled();
    expect(second.window.unmaximize).not.toHaveBeenCalled();
  });
});
