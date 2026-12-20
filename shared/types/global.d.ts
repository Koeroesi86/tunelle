import type { DatabaseSync as Database } from 'node:sqlite';
import type { BrowserWindow } from 'electron';
import type { LoudnessApi } from './loudness';

export interface ElectronApi {
  send: (channel: string, payload?: unknown) => void;
  on: <T = unknown>(channel: string, listener: (payload: T) => void) => void;
  getPathForFile: (file: File) => string;
  /** The app was built without the binary of the native engine, so it plays without it */
  engineMissing: boolean;
  /** The app runs in a Flatpak sandbox, where the engine reaches only the sound server */
  flatpak: boolean;
  /** Something blurs behind the translucent parts of the window (see window-backdrop.ts) */
  blurred: boolean;
  /** The window is not transparent, so there is nothing to blur behind it (Windows 10) */
  opaque: boolean;
  /** The main process shows the player in the media controls of the desktop (MPRIS, Linux), so the page does not use navigator.mediaSession */
  mpris: boolean;
  /** With the native engine, the main process shows the media controls of macOS and Windows */
  engineControls: boolean;
}

export interface AppWindows {
  main: BrowserWindow | null;
}

declare global {
  interface Window {
    electronAPI: ElectronApi;
    loudnessAPI: LoudnessApi;
  }

  // main process state shared between modules
  var _appDataPath: string;
  var _appId: string;
  var _database: Database | undefined;
}
