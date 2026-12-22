import { app, ipcMain } from 'electron';
import type { IpcMainEvent } from 'electron';
import type { SystemAccent } from '@shared/schemas/system-accent';
import { sendIfAlive } from '../utils/send-if-alive';
import { startSystemAccent } from '../services/system-accent/system-accent';
import type { SystemAccentService } from '../services/system-accent/system-accent';
import type { ListenerContext } from './listener-context';

/** Tells the page the accent colour of the system, now when it asks and again whenever it changes. See docs/app/system-accent.md */
const registerSystemAccentListeners = ({ windows }: ListenerContext) => {
  let service: SystemAccentService | undefined;

  const onChange = (accent: SystemAccent) => {
    if (windows.main) sendIfAlive(windows.main.webContents, 'SYSTEM_ACCENT', accent);
  };

  startSystemAccent(onChange).then(
    (started) => {
      service = started;
      onChange(started.current());
    },
    (error: unknown) => console.error('The accent colour of the system is not available', error)
  );

  ipcMain.on('SYSTEM_ACCENT_GET', (event: IpcMainEvent) => {
    try {
      sendIfAlive(event.sender, 'SYSTEM_ACCENT', service?.current());
    } catch (error) {
      console.error('The accent colour of the system was not read', error);
    }
  });

  app.on('will-quit', () => service?.close());
};

export default registerSystemAccentListeners;
