import type { BrowserWindow } from 'electron';

// isMaximized() of the window is not working, so the events are followed
const maximizedWindows = new WeakSet<BrowserWindow>();

/** Tells the page of a window when it is maximized and when it is not */
export const watchMaximize = (window: BrowserWindow) => {
  const tell = (maximized: boolean) => window.webContents.send('MAXIMIZED_APP', { maximized });

  window.on('maximize', () => {
    maximizedWindows.add(window);
    tell(true);
  });
  window.on('unmaximize', () => {
    maximizedWindows.delete(window);
    tell(false);
  });
};

export const toggleMaximize = (window: BrowserWindow) => (maximizedWindows.has(window) ? window.unmaximize() : window.maximize());
