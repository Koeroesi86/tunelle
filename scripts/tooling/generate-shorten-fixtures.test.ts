import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { memoryFs } from '../../electron/test-memory-fs';
import { toShorten, toTone } from './shorten-file';

vi.mock('fs', () => ({ ...memoryFs.sync, default: memoryFs.sync }));

describe('generate-shorten-fixtures', () => {
  const argv = process.argv;

  beforeEach(() => {
    memoryFs.reset();
    memoryFs.sync.mkdirSync('/shorten');
    process.argv = ['node', 'generate-shorten-fixtures.ts', '/shorten'];
  });

  afterEach(() => {
    process.argv = argv;
  });

  it('writes the two tones as Shorten files of version 2, smaller than their PCM', async () => {
    vi.resetModules();
    await import('./generate-shorten-fixtures');

    expect(memoryFs.sync.readdirSync('/shorten')).toEqual(['1-concert-a.shn', '2-octave-up.shn']);
    const [first, second] = ['1-concert-a.shn', '2-octave-up.shn'].map((name) => Buffer.from(memoryFs.sync.readFileSync(`/shorten/${name}`)));
    expect(first.subarray(0, 5)).toEqual(Buffer.from('ajkg\x02', 'latin1'));
    expect(first.equals(toShorten(toTone(440)))).toBe(true);
    expect(second.equals(toShorten(toTone(880)))).toBe(true);
    expect(first.length).toBeLessThan(toTone(440).byteLength);
  }, 30000);
});

const toBits = (bytes: Buffer) => Array.from(bytes, (byte) => byte.toString(2).padStart(8, '0')).join('');

describe('toShorten', () => {
  it('codes the parameters, the WAV header and the differences of a short block, bit by bit', () => {
    const wavHeader = Buffer.concat([
      Buffer.from('RIFF\x28\0\0\0WAVEfmt \x10\0\0\0\x01\0\x01\0', 'latin1'),
      // 44100 Hz, 88200 bytes a second, 2 bytes a frame, 16 bit
      Buffer.from('44ac00008858010002001000', 'hex'),
      Buffer.from('data\x04\0\0\0', 'latin1'),
    ]);
    const expected = [
      // file type 5, 1 channel, blocks of 256, no LPC, no means, nothing to skip
      ...['1111101', '10111', '001011100000000', '1001', '1001', '1001'],
      // VERBATIM of 44 bytes
      ...['00101', '0101100', ...Array.from(wavHeader, (byte) => `1${toBits(Buffer.from([byte]))}`)],
      // BLOCKSIZE 2, DIFF1 with a residual size of 0, the differences 1 and -2, QUIT
      ...['0101', '110110', '101', '1000', '010', '011', '0100'],
    ].join('');

    expect(toBits(toShorten(Int16Array.of(1, -1)).subarray(5))).toBe(expected.padEnd(Math.ceil(expected.length / 8) * 8, '0'));
  });
});
