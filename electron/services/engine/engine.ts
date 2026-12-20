import { spawn } from 'child_process';
import { existsSync } from 'fs';
import { join } from 'path';
import { createInterface } from 'readline';
import type { z } from 'zod';
import { engineCommandSchema, engineDataSchema, engineDeviceFormatSchema, engineEventSchema } from '@shared/schemas/engine';
import type { EngineCommand, EngineEvent } from '@shared/schemas/engine';
import { logError } from '../../utils/log-error';
import { isFlatpak } from '../ffmpeg/is-flatpak';

/** Given with a load, the track is queued: it takes over from the current one without a gap, at this normalization gain */
export type NextTrack = { gain: number };

export type Engine = {
  /** Sends a command; one that is not valid is refused here, not by the engine */
  send: (command: EngineCommand) => void;
  /** Answers a `need`; no bytes say that the track has no more */
  sendData: (id: number, offset: number, bytes: Buffer) => void;
  /** Hears the events of the engine; the function that is returned stops listening */
  onEvent: (listener: (event: EngineEvent) => void) => () => void;
  /** Settles with the exit code when the process ends, also when it was never able to start */
  exited: Promise<number | null>;
  /** Asks the engine to quit and ends it if it does not */
  close: () => void;
};

const killAfter = 2000;

const readJson = (line: string): unknown => {
  try {
    return JSON.parse(line);
  } catch {
    return undefined;
  }
};

const parseEvent = (line: string): EngineEvent | undefined => {
  const parsed = engineEventSchema.safeParse(readJson(line));
  if (!parsed.success) logError(new Error(`The engine said something that is not an event: ${line}`));
  return parsed.data;
};

/** Writes the format that a device had back, with a short run of the engine, for one that ended before it did. See docs/app/native-engine-device.md */
const restoreDeviceFormat = (device: string, format: unknown) => {
  const restorer = spawn(enginePath(), ['--restore-format', device, JSON.stringify(format)], { stdio: ['ignore', 'ignore', 'pipe'] });
  restorer.stderr.on('data', (data: Buffer) => logError(new Error(`engine: ${data.toString().trim()}`)));
  restorer.on('error', logError);
};

/** Where the engine is: `TUNELLE_ENGINE` in the tests and in development, the resources of the package otherwise. See docs/app/native-engine.md */
const enginePath = () =>
  process.env.TUNELLE_ENGINE ?? join(process.resourcesPath, 'engine', process.platform === 'win32' ? 'tunelle-engine.exe' : 'tunelle-engine');

/** Tells the preload script through these arguments that there is no binary to start (`engineMissing`) and that the app is in a Flatpak (`flatpak`) */
export const getEngineArguments = () => [...(existsSync(enginePath()) ? [] : ['--engine-missing']), ...(isFlatpak() ? ['--flatpak'] : [])];

/** Starts the engine in a process of its own, so a failure of the driver of a device does not reach the window. It plays to the default device; `TUNELLE_ENGINE_OUTPUT=file:<path>` writes the samples to that file. */
export const startEngine = (): Engine => {
  const output = process.env.TUNELLE_ENGINE_OUTPUT ?? 'device';
  const listeners = new Set<(event: EngineEvent) => void>();
  const child = spawn(enginePath(), ['--output', output, ...(process.env.TUNELLE_ENGINE_REALTIME === '1' ? ['--realtime'] : [])], {
    stdio: ['pipe', 'pipe', 'pipe'],
    // the ALSA plugin of PulseAudio asks for 12 ms otherwise, which a busy machine misses. See docs/app/native-engine-load.md
    env: { PULSE_LATENCY_MSEC: '100', ...process.env },
  });

  // the format the device had before the engine changed it, until the engine says that it has put it back
  let changed: Extract<z.infer<typeof engineDeviceFormatSchema>, { event: 'deviceFormat' }> | undefined;

  createInterface({ input: child.stdout }).on('line', (line) => {
    const kept = engineDeviceFormatSchema.safeParse(readJson(line));
    if (kept.success) {
      changed = kept.data.event === 'deviceFormat' ? kept.data : undefined;
      return;
    }
    const event = parseEvent(line);
    if (event) listeners.forEach((listener) => listener(event));
  });
  child.stderr.on('data', (data: Buffer) => logError(new Error(`engine: ${data.toString().trim()}`)));
  child.stdin.on('error', logError);

  const exited = new Promise<number | null>((resolve) => {
    child.once('exit', (code) => {
      if (changed) restoreDeviceFormat(changed.device, changed.format);
      resolve(code);
    });
    child.once('error', (error) => {
      logError(error);
      resolve(null);
    });
  });

  return {
    send: (command) => {
      child.stdin.write(`${JSON.stringify(engineCommandSchema.parse(command))}\n`);
    },
    sendData: (id, offset, bytes) => {
      child.stdin.write(`${JSON.stringify(engineDataSchema.parse({ cmd: 'data', id, offset, length: bytes.length }))}\n`);
      child.stdin.write(bytes);
    },
    onEvent: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    exited,
    close: () => {
      const timer = setTimeout(() => child.kill(), killAfter);
      child.stdin.end(`${JSON.stringify({ cmd: 'quit' })}\n`);
      exited.finally(() => clearTimeout(timer)).catch(logError);
    },
  };
};
