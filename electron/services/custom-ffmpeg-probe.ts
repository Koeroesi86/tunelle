import { execFile } from 'child_process';
import { z } from 'zod';
import { logError } from '../utils/log-error';

/** Timeout for probing ffmpeg commands */
export const versionTimeoutMs = 5000;
export const decodersTimeoutMs = 30000;

/** Result of probing an ffmpeg binary */
export interface FfmpegProbeResult {
  success: boolean;
  version?: string;
  libavcodec?: number | undefined;
  decoders: string[];
  demuxers: string[];
  error?: string | null;
}

/** Parse ffmpeg -version output to extract library version */
export const parseVersionOutput = (output: string): { 
  libavcodec: number | undefined; 
  programVersion: string 
} => {
  let libavcodec: number | undefined;
  
  for (const line of output.split('\n')) {
    // Match "Lavc xxx.yyy.zzz/program_name" or similar
    const match = line.match(/Lavc\s+(\d+)\.\S+/);
    if (match) {
      libavcodec = parseInt(match[1], 10);
      break;
    }
  }

  return { libavcodec, programVersion: '' };
};

/** Check if ffmpeg version meets minimum requirement (6.1+) */
export const meetsMinimumVersion = (libavcodec: number | undefined): boolean => {
  // FFmpeg 6.1 uses libavcodec 60.31, so require >= 60
  return libavcodec !== undefined && libavcodec >= 60;
};

/** Required decoders for the decoder proxy to work */
export const REQUIRED_DECODERS = [
  'flac', 'vorbis', 'alac', 'wavpack', 'aiff', 
  'dvd_audio', 'dsd_low', 'dst' // DST demuxer comes from iff demuxer
];

/** Probe an ffmpeg binary */
export const probeFfmpeg = (ffmpegPath: string): Promise<FfmpegProbeResult> => {
  return new Promise((resolve) => {
    let decoderOutput = '';
    
    // Run -version first to check version, then list decoders if needed
    execFile(
      ffmpegPath, 
      ['-hide_banner', '-decoders'], 
      { timeout: decodersTimeoutMs, windowsHide: true },
      (error, stdout) => {
        const result: FfmpegProbeResult = {
          success: !error,
          decoders: error ? [] : extractDecoders(stdout || ''),
          demuxers: [], // We'd need a separate call for this
          error: error?.message || null
        };

        resolve(result);
      }
    );
  });
};

/** Extract decoder names from -decoders output */
const extractDecoders = (text: string): string[] => {
  return text.split('\n')
    .map(line => line.trim())
    .filter(line => line && /^[a-z]/i.test(line)) // Decoder names start with letter
    .slice(1); // Skip first empty or header line
};

/** Check if a binary has all required capabilities */
export const checkCapabilities = (result: FfmpegProbeResult): { 
  hasCapabilities: boolean; 
  missing?: string | undefined 
} => {
  if (!result.success) return { hasCapabilities: false };

  // Check minimum version
  const { meetsMinimumVersion } = parseVersionOutput(result.programVersion || '');
  
  if (!meetsMinimumVersion()) {
    return { hasCapabilities: false, missing: 'FFmpeg 6.1 or newer (libavcodec >= 60)' };
  }

  // Check required decoders (simplified check)
  for (const decoder of REQUIRED_DECODERS) {
    if (!result.decoders.includes(decoder)) {
      return { hasCapabilities: false, missing: `decoder "${decoder}" not available` };
    }
  }

  return { hasCapabilities: true };
};

/** Run ffmpeg with a timeout */
export const execFfmpegWithTimeout = (ffmpegPath: string, args: string[], timeoutMs: number): Promise<string> => {
  return new Promise((resolve, reject) => {
    execFile(ffmpegPath, args, { timeout: timeoutMs, windowsHide: true }, (error, stdout) => {
      if (!error && stdout.trim()) {
        resolve(stdout);
      } else {
        const stderr = error?.stderr || '';
        reject(new Error(`FFmpeg failed: ${error?.message || 'Unknown error'}`));
      }
    });
  });
};