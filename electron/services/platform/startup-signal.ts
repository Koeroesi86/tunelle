import { ipcMain } from 'electron';
import type { AppWindows } from '@shared/types/global';
import { sendIfAlive } from '../../utils/send-if-alive';

/**
 * Tells the page that the app has started (the database is open and the listeners answer), which is when it mounts the player under the splash.
 * The page asks too, as it may load after the message was sent. See docs/app/startup.md
 */
export const createStartupSignal = (windows: AppWindows) => {
  let started = false;
  // the main window of the moment: it can be closed and opened again. See docs/app/window-reopen.md
  const send = () => windows.main && sendIfAlive(windows.main.webContents, 'APP_STARTED');

  ipcMain.on('STARTUP_STATUS', (event) => {
    if (started && event.sender === windows.main?.webContents) send();
  });

  return {
    start: () => {
      started = true;
      send();
    },
  };
};
