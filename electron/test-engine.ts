import { expect, vi } from 'vitest';
import fs from 'fs';
import path from 'path';
import type { EngineEvent } from '@shared/schemas/engine';
import { startEngine } from './services/engine/engine';

const engineBinary = path.resolve(
  __dirname,
  '..',
  'native',
  'engine',
  'target',
  'debug',
  process.platform === 'win32' ? 'tunelle-engine.exe' : 'tunelle-engine'
);

export type TestEngine = ReturnType<typeof startEngine>;

/** Runs the engine, writing to `out`, until `tracks` tracks ended or failed, and gives its events and the samples it wrote */
export const playThroughEngine = async (out: string, commands: Parameters<TestEngine['send']>[0][], load?: (engine: TestEngine) => unknown, tracks = 1) => {
  // Vitest ends a stubbed variable after each test
  vi.stubEnv('TUNELLE_ENGINE', engineBinary);
  vi.stubEnv('TUNELLE_ENGINE_OUTPUT', `file:${out}`);
  const engine = startEngine();
  const events: EngineEvent[] = [];
  engine.onEvent((event) => events.push(event));
  await vi.waitFor(() => expect(events).toContainEqual({ event: 'ready' }), { timeout: 15000 });
  await load?.(engine);
  commands.forEach((command) => engine.send(command));
  const finished = () => events.filter((event) => ['advanced', 'ended', 'error', 'playbackFailed'].includes(event.event)).length;
  await vi.waitFor(() => expect(finished()).toBe(tracks), { timeout: 15000 });
  engine.close();
  await engine.exited;
  const bytes = fs.readFileSync(out);
  return { events, samples: new Float32Array(bytes.buffer, bytes.byteOffset, bytes.length / 4) };
};
