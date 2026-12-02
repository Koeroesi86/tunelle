import { app, dialog, type BrowserWindow } from 'electron';
import path from 'path';
import * as fs from 'fs';

/** Result of a custom ffmpeg selection */
export interface FfmpegSelectionResult {
  /** The selected binary path (undefined if cancelled) */
  path: string | undefined;
  /** Whether the user chose to reset to bundled */
  resetToBundled: boolean;
}

/** Default options for opening the file dialog */
const FILE_DIALOG_OPTIONS = {
  properties: ['openFile', 'showHiddenFiles'],
  filters: [
    { name: 'Executables', extensions: [''] }, // Show all files, filter in code if needed
    { name: 'All Files' }
  ],
  title: 'Select Custom FFmpeg Binary',
};

/** Get the path to the bundled ffmpeg binary for reset */
const getBundledFfmpegPath = (): string => {
  const bundlePath = app.isPackaged 
    ? path.join(process.resourcesPath, 'ffmpeg')
    : path.join(app.getAppPath(), '..', '.cache', 'ffmpeg', 'install', 'bin');
  
  return process.platform === 'win32' 
    ? path.join(bundlePath, 'ffmpeg.exe') 
    : bundlePath;
};

/** Show a dialog to select or reset the custom ffmpeg binary */
export const showFfmpegSelectionDialog = (mainWindow: BrowserWindow): Promise<FfmpegSelectionResult> => {
  return new Promise((resolve) => {
    // Get current settings from file directly
    let currentPath: string | undefined;
    
    try {
      const appDataPath = process.env.TUNELLE_APP_DATA || '';
      
      if (!appDataPath) {
        resolve({ path: undefined, resetToBundled: false });
        return;
      }

      // Try to read from settings file
      const settingsFile = path.join(appDataPath, './custom-ffmpeg.json');
      try {
        if (fs.existsSync(settingsFile)) {
          const content = fs.readFileSync(settingsFile, 'utf8').trim();
          if (content && !/^$/m.test(content)) {
            const settings = JSON.parse(content);
            currentPath = settings.path || undefined;
          }
        }
      } catch {
        // Settings file doesn't exist or can't be parsed - that's ok
      }
    } catch {
      // Environment not set up properly
    }

    mainWindow.show();
    
    const result = dialog.showOpenDialogSync(mainWindow, {
      ...FILE_DIALOG_OPTIONS,
      defaultPath: currentPath || '',
      title: `Select Custom FFmpeg`,
      message: 'Choose an ffmpeg binary to use with Tunelle. The app will probe it for version and capabilities.',
    });

    if (!result || result.filePaths.length === 0) {
      // User cancelled or no file selected
      resolve({ path: undefined, resetToBundled: false });
      return;
    }

    const selectedPath = result.filePaths[0];
    
    // Validate that it's actually an executable and ffmpeg exists
    let isValid = true;
    if (!fs.existsSync(selectedPath)) {
      isValid = false;
    } else if (process.platform === 'win32') {
      isValid = selectedPath.toLowerCase().endsWith('.exe');
    }

    if (!isValid) {
      dialog.showErrorBox(
        'Invalid Selection',
        `The selected file "${selectedPath}" is not a valid ffmpeg binary. Please try again.`
      );
      
      // Allow retry or cancel - for now, resolve with cancel
      resolve({ path: undefined, resetToBundled: false });
      return;
    }

    resolve({ 
      path: selectedPath, 
      resetToBundled: false 
    });
  });
};

/** Show dialog to reset to bundled ffmpeg */
export const showResetFfmpegDialog = (mainWindow: BrowserWindow): Promise<{ reset: boolean }> => {
  return new Promise((resolve) => {
    mainWindow.show();

    const result = dialog.showMessageBoxSync(mainWindow, {
      type: 'warning',
      buttons: ['Reset to bundled ffmpeg', 'Cancel'],
      message: 'Are you sure you want to reset to the bundled FFmpeg binary?',
      detail: `This will remove your custom FFmpeg selection. The app will use the bundled version that ships with Tunelle.\n\nNote: If you're using a custom FFmpeg because some formats don't play, be aware that the bundled FFmpeg may not support all formats.`
    });

    resolve({ reset: result === 0 }); // 0 = first button (Reset)
  });
};

/** Get binary info for display */
export const getFfmpegBinaryInfo = (binaryPath?: string): { 
  path: string; 
  executable: boolean; 
  exists: boolean; 
} => {
  if (!binaryPath) return { path: 'None', executable: false, exists: false };

  // Check if it's an executable based on platform
  let isExecutable = true;
  if (process.platform === 'win32') {
    isExecutable = binaryPath.toLowerCase().endsWith('.exe');
  } else if (binaryPath.endsWith('/ffmpeg') || binaryPath.endsWith('\\ffmpeg')) {
    // Unix-style naming convention, assume executable
  }

  return { 
    path: binaryPath, 
    executable: isExecutable, 
    exists: fs.existsSync(binaryPath) 
  };
};