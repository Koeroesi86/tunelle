import { describe, expect, it, vi } from 'vitest';
import { focusWindow, holdSingleInstance } from './single-instance';

const createWindow = (minimized: boolean) => ({ isMinimized: vi.fn(() => minimized), restore: vi.fn(), show: vi.fn(), focus: vi.fn() });

const createApp = (lock: boolean) => ({ requestSingleInstanceLock: vi.fn(() => lock), on: vi.fn() });

describe('focusWindow', () => {
  it('shows and focuses a window', () => {
    const window = createWindow(false);

    focusWindow(window);

    expect(window.restore).not.toHaveBeenCalled();
    expect(window.show).toHaveBeenCalled();
    expect(window.focus).toHaveBeenCalled();
  });

  it('restores a minimized window first', () => {
    const window = createWindow(true);

    focusWindow(window);

    expect(window.restore).toHaveBeenCalled();
    expect(window.focus).toHaveBeenCalled();
  });

  it('does nothing without a window', () => {
    expect(() => focusWindow(null)).not.toThrow();
  });
});

describe('holdSingleInstance', () => {
  it('hands the arguments of a later start to the files to open', () => {
    const app = createApp(true);
    const onStart = vi.fn();

    holdSingleInstance(app, vi.fn(), vi.fn(), onStart);
    app.on.mock.calls[0][1]({}, ['Tunelle', '/music/a.flac'], '/home');

    expect(onStart).toHaveBeenCalledWith(['Tunelle', '/music/a.flac'], '/home');
  });

  it('carries on and answers a later start by showing the window, when it comes and not when the lock is taken', () => {
    const app = createApp(true);
    const showWindow = vi.fn();
    const exit = vi.fn();

    holdSingleInstance(app, showWindow, exit, vi.fn());

    expect(exit).not.toHaveBeenCalled();
    expect(app.on).toHaveBeenCalledWith('second-instance', expect.any(Function));
    expect(showWindow).not.toHaveBeenCalled();

    app.on.mock.calls[0][1]();

    expect(showWindow).toHaveBeenCalledTimes(1);
  });

  it('leaves at once when another start holds the lock', () => {
    const app = createApp(false);
    const exit = vi.fn();

    holdSingleInstance(app, vi.fn(), exit, vi.fn());

    expect(exit).toHaveBeenCalledWith(0);
    expect(app.on).not.toHaveBeenCalled();
  });
});
