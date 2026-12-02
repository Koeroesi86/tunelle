import { join, resolve } from 'path';
import { app } from 'electron';
import { readFileSync } from 'fs';

/** Get the custom ffmpeg binary path if set via environment or settings */
export const getCustomFfmpegPath = (): string | undefined => {
  // First check TUNELLE_FFMPEG env var (testing only)
  if (process.env.TUNELLE_FFMPEG) {
    return resolve(process.env.TUNELLE_FFMPEG);
  }

  // Then check settings file - simplified approach for PR1
  try {
    const appDataPath = process.env.TUNELLE_APP_DATA;
    
    if (!appDataPath) return undefined;

    // Try to read custom ffmpeg path from a simple JSON file
    const settingsFile = resolve(appDataPath, './custom-ffmpeg.json');
    try {
      const content = readFileSync(settingsFile, 'utf8').trim();
      if (content && !/^$/m.test(content)) {
        const settings = JSON.parse(content);
        return settings.path || undefined;
      }
    } catch {
      // Settings file doesn't exist or can't be parsed - that's ok
    }
  } catch {
    // Environment not set up properly
  }

  return undefined;
};

/** Get the ffmpeg program path - custom binary first, then bundled */
export const ffmpegProgram = (name: 'ffmpeg' | 'ffprobe' = 'ffmpeg'): string => {
  const customPath = getCustomFfmpegPath();
  
  if (customPath) {
    return resolve(customPath);
  }

  // Fall back to bundled binary
  return join(
    app.isPackaged ? join(process.resourcesPath, 'ffmpeg') : join(app.getAppPath(), '..', '.cache', 'ffmpeg', 'install', 'bin'),
    process.platform === 'win32' ? `${name}.exe` : name
  );
};

/** Get the ffprobe program path */
export const ffmpegProbe = (): string => {
  return ffmpegProgram('ffprobe');
};

/** Check if a binary is valid and usable */
export async function checkFfmpegBinary(binaryPath: string): Promise<boolean> {
  try {
    // Simple check - can the program run?
    const { execFile } = await import('child_process');
    
    return new Promise((resolve) => {
      execFile(
        binaryPath, 
        ['-version'], 
        { timeout: 5000, windowsHide: true },
        (error) => resolve(!error)
      );
    });
  } catch {
    return false;
  }
}

/** Get probe results for a binary */
export async function getFfmpegProbeResults(binaryPath: string): Promise<import('../services/custom-ffmpeg-probe').FfmpegProbeResult | undefined> {
  try {
    const resultModule = require('../services/custom-ffmpeg-probe');
    return await resultModule.probeFfmpeg(binaryPath);
  } catch {
    // Module not loaded yet - will fail later when actually needed
    return undefined;
  }
}

/** Record an event for fallback/failure tracking */
export function recordFfmpegEvent(
  codec: string, 
  type: 'fallback' | 'failed', 
  errorMessage?: string
): void {
  try {
    const appDataPath = process.env.TUNELLE_APP_DATA;
    
    if (!appDataPath) return;

    const fallbackModule = require('../services/custom-ffmpeg-fallback');
    
    let data: import('../services/custom-ffmpeg-fallback').FfmpegFallbackData;
    try {
      data = fallbackModule.readCustomFfmpegFallback(appDataPath);
    } catch {
      data = { records: {}, currentBinaryPath: undefined };
    }

    const newData = fallbackModule.recordFfmpegEvent(data, codec, type, errorMessage || '');
    
    // Save to file
    try {
      const { mkdirSync, writeFileSync } = require('fs');
      const pathModule = require('path');
      
      mkdirSync(pathModule.resolve(appDataPath, './custom-ffmpeg-fallback.json').dir, { recursive: true });
      writeFileSync(
        pathModule.resolve(appDataPath, './custom-ffmpeg-fallback.json'), 
        JSON.stringify(newData)
      );
    } catch (error) {
      // Failed to persist - log but continue
      console.error('Failed to save fallback data:', error);
    }
  } catch {
    // Module not loaded yet - will be available later when actually needed
  }
}

/** Get current binary path for tracking */
export function getCurrentFfmpegPath(): string | undefined {
  return getCustomFfmpegPath();
}