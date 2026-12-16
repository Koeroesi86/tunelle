/** The side of the engine of the comparison with Chromium: a WAV in, the samples or the spectrum bytes out */
import { spawn } from 'child_process';
import fs from 'fs';
import path from 'path';
import readline from 'readline';
import { engineEventSchema, type EngineCommand, type EngineEvent } from '../../shared/schemas/engine';

export const engineBinary = path.resolve(__dirname, '../../native/engine/target/release/tunelle-engine');

interface Render {
  wav: string;
  rate: number;
  before?: EngineCommand[];
  /** How often the spectrum is read after the end, the last read is returned */
  spectrumReads?: number;
}

export const renderWithEngine = ({ wav, rate, before = [], spectrumReads = 0 }: Render) =>
  new Promise<{ samples: Float32Array; bins: number[] }>((resolve, reject) => {
    const out = `${wav}.${rate}.pcm`;
    const engine = spawn(engineBinary, ['--output', `file:${out}`, '--rate', String(rate)], { stdio: ['pipe', 'pipe', 'inherit'] });
    const send = (command: EngineCommand) => engine.stdin.write(`${JSON.stringify(command)}\n`);
    let bins: number[] = [];
    let reads = 0;
    const quitWhenRead = () => reads === spectrumReads && send({ cmd: 'quit' });
    const handlers: Partial<Record<EngineEvent['event'], (event: EngineEvent) => void>> = {
      ended: () => {
        Array.from({ length: spectrumReads }).forEach(() => send({ cmd: 'spectrum' }));
        quitWhenRead();
      },
      spectrum: (event) => {
        bins = 'bins' in event ? event.bins : bins;
        reads++;
        quitWhenRead();
      },
      error: (event) => reject(new Error('message' in event ? event.message : event.event)),
    };
    readline.createInterface({ input: engine.stdout }).on('line', (line) => {
      const event = engineEventSchema.parse(JSON.parse(line));
      handlers[event.event]?.(event);
    });
    engine.on('error', reject);
    engine.on('close', () => {
      const bytes = fs.readFileSync(out);
      resolve({ samples: new Float32Array(bytes.buffer, bytes.byteOffset, bytes.length / 4), bins });
    });
    [...before, { cmd: 'load' as const, path: wav }, { cmd: 'play' as const }].forEach(send);
  });
