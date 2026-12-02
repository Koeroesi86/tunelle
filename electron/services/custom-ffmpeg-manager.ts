import { resolve } from 'path';

let managerImpl: CustomFfmpegManager | null = null;
const settingsModule = require('./custom-ffmpeg-settings');

/** Get the current custom ffmpeg manager */
export const getCustomFfmpegManager = (): CustomFfmpegManager => {
  if (managerImpl) return managerImpl;

  // Initialize with app data path from environment
  const appDataPath = process.env.TUNELLE_APP_DATA;

  class CustomFfmpegManagerImpl implements CustomFfmpegManager {
    private settings: import('./custom-ffmpeg-settings').CustomFfmpegSettings;
    
    constructor() {
      this.settings = settingsModule.readCustomFfmpegSettings(appDataPath || '');
    }

    getSettings(): import('./custom-ffmpeg-settings').CustomFfmpegSettings {
      return this.settings;
    }
  }

  managerImpl = new CustomFfmpegManagerImpl();
  return managerImpl;
};

/** Reset the manager singleton (useful for tests) */
export const resetCustomFfmpegManager = (): void => {
  managerImpl = null;
};

// Interface used by the implementation
interface CustomFfmpegManager {
  getSettings(): import('./custom-ffmpeg-settings').CustomFfmpegSettings;
}