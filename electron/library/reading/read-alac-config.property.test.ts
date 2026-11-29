import fc from 'fast-check';
import { describe, expect, it, vi } from 'vitest';
import { damaged } from '../../../shared/test-damaged-bytes';
import { propertyParameters } from '../../../shared/test-properties';
import { readAlacConfig } from './read-alac-config';

let file: Buffer = Buffer.alloc(0);
let reads = 0;

vi.mock('fs', () => {
  const open = async () => ({
    // refuses what Node refuses, and a reader that does not stop
    read: async (buffer: Buffer, offset: number, length: number, position: number) => {
      reads += 1;
      if (reads > 1_000) throw new Error('The reader does not stop reading');
      if (!Number.isSafeInteger(position) || position < 0) throw new RangeError(`ERR_OUT_OF_RANGE position ${position}`);
      return { buffer, bytesRead: file.subarray(position, position + length).copy(buffer, offset) };
    },
    close: async () => undefined,
  });
  return { default: { promises: { open } }, promises: { open } };
});

const bitDepths = [16, 20, 24, 32];

const config = (bitDepth: number, sampleRate: number) => {
  const bytes = Buffer.alloc(24);
  bytes.writeUInt8(bitDepth, 5);
  bytes.writeUInt32BE(sampleRate, 20);
  return bytes;
};

const box = (name: string, ...content: Buffer[]) => {
  const body = Buffer.concat(content);
  const header = Buffer.alloc(8);
  header.writeUInt32BE(body.length + 8);
  header.write(name, 4, 'latin1');
  return Buffer.concat([header, body]);
};

const chunk = (name: string, body: Buffer) => {
  const header = Buffer.alloc(12);
  header.write(name, 0, 'latin1');
  header.writeBigInt64BE(BigInt(body.length), 4);
  return Buffer.concat([header, body]);
};

const alacBox = (bitDepth: number, sampleRate: number) => box('alac', Buffer.alloc(4), config(bitDepth, sampleRate));

const cafStart = Buffer.from('caff\0\x01\0\0', 'latin1');
const mp4Start = box('ftyp', Buffer.from('M4A '));

const mp4 = (before: number, cookie: Buffer) => Buffer.concat([mp4Start, box('mdat', Buffer.alloc(before)), box('moov', box('trak', cookie))]);
const caf = (before: number, cookie: Buffer) => Buffer.concat([cafStart, chunk('free', Buffer.alloc(before)), chunk('kuki', cookie)]);

const read = (name: string, bytes: Buffer) => {
  file = bytes;
  reads = 0;
  return readAlacConfig(name);
};

const check = async (name: string, bytes: Buffer) => {
  const found = await read(name, bytes);
  if (!found) return;
  expect(bitDepths).toContain(found.bitsPerSample);
  expect(Number.isSafeInteger(found.sampleRate)).toBe(true);
  expect(found.sampleRate).toBeGreaterThan(0);
};

const behind = (start: Buffer) => fc.uint8Array({ maxLength: 400 }).map((rest) => Buffer.concat([start, rest]));
const bytesOf = (valid: Buffer, start: Buffer) =>
  fc.oneof(
    damaged(valid).map((bytes) => Buffer.from(bytes)),
    behind(start)
  );

describe('readAlacConfig with any bytes', () => {
  it.each([
    { name: 'a.m4a', valid: mp4(32, alacBox(24, 96000)), start: mp4Start },
    { name: 'a.caf', valid: caf(32, alacBox(24, 96000)), start: cafStart },
  ])('gives a depth and a rate or nothing for $name, and never throws', async ({ name, valid, start }) => {
    await fc.assert(
      fc.asyncProperty(bytesOf(valid, start), (bytes) => check(name, bytes)),
      propertyParameters
    );
  });

  it('finds the configuration of any valid file', async () => {
    await fc.assert(
      fc.asyncProperty(fc.constantFrom(...bitDepths), fc.integer({ min: 1, max: 0xffffffff }), fc.nat(300), async (bitsPerSample, sampleRate, before) => {
        const files = [
          ['a.m4a', mp4(before, alacBox(bitsPerSample, sampleRate))],
          ['a.caf', caf(before, config(bitsPerSample, sampleRate))],
          ['a.caf', caf(before, alacBox(bitsPerSample, sampleRate))],
        ] as const;
        for (const [name, bytes] of files) expect(await read(name, bytes)).toEqual({ bitsPerSample, sampleRate });
      }),
      propertyParameters
    );
  });
});
