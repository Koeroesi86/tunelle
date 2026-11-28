import { beforeEach, describe, expect, it, vi } from 'vitest';
import { memoryFs } from '../../test-memory-fs';
import { readAlacConfig } from './read-alac-config';

vi.mock('fs', () => ({ ...memoryFs.sync, promises: memoryFs.promises, default: { ...memoryFs.sync, promises: memoryFs.promises } }));

const config = (bitDepth: number, sampleRate: number) => {
  const bytes = Buffer.alloc(24);
  bytes.writeUInt32BE(4096);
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

const alacBox = (bitDepth: number, sampleRate: number) => box('alac', Buffer.alloc(4), config(bitDepth, sampleRate));

/** The sample entry says 48 kHz and 16 bit, as ffmpeg writes it for a rate it can not hold */
const sampleEntry = (cookie: Buffer) => box('alac', Buffer.alloc(24), Buffer.from([0xbb, 0x80, 0, 0]), cookie);

const mp4 = (...boxes: Buffer[]) => Buffer.concat([box('ftyp', Buffer.from('M4A ')), ...boxes]);

const movie = (cookie: Buffer) => box('moov', box('trak', box('stsd', Buffer.alloc(8), sampleEntry(cookie))));

/** A box whose size is in the 8 bytes after its name */
const largeBox = (name: string, length: number) => {
  const header = Buffer.alloc(16);
  header.writeUInt32BE(1);
  header.write(name, 4, 'latin1');
  header.writeBigUInt64BE(BigInt(length + 16), 8);
  return Buffer.concat([header, Buffer.alloc(length)]);
};

const chunk = (name: string, body: Buffer, size = body.length) => {
  const header = Buffer.alloc(12);
  header.write(name, 0, 'latin1');
  header.writeBigInt64BE(BigInt(size), 4);
  return Buffer.concat([header, body]);
};

const caf = (...chunks: Buffer[]) => Buffer.concat([Buffer.from('caff\0\x01\0\0', 'latin1'), chunk('desc', Buffer.alloc(32)), ...chunks]);

const read = (name: string, content: Buffer) => {
  memoryFs.sync.writeFileSync(name, content);
  return readAlacConfig(name);
};

describe('readAlacConfig', () => {
  beforeEach(() => {
    memoryFs.reset();
    memoryFs.sync.mkdirSync('/music');
  });

  it.each([
    ['after the sound', mp4(box('mdat', Buffer.alloc(64)), movie(alacBox(24, 96000)))],
    ['past a box with a size of 8 bytes', mp4(largeBox('mdat', 40), movie(alacBox(24, 96000)))],
    ['in a movie box that goes to the end of the file', mp4(Buffer.concat([Buffer.from('\0\0\0\0moov', 'latin1'), alacBox(24, 96000)]))],
  ])('gives the depth and the rate of the configuration of an MP4, %s', async (_, content) => {
    expect(await read('/music/a.m4a', content)).toEqual({ bitsPerSample: 24, sampleRate: 96000 });
  });

  it.each([
    ['alone, as Apple writes it', config(16, 44100)],
    ['in its box, as ffmpeg writes it', Buffer.concat([box('frma', Buffer.from('alac')), alacBox(16, 44100)])],
  ])('gives them for a CAF file with the configuration %s', async (_, cookie) => {
    expect(await read('/music/a.CAF', caf(chunk('kuki', cookie), chunk('data', Buffer.alloc(16), -1)))).toEqual({
      bitsPerSample: 16,
      sampleRate: 44100,
    });
  });

  it.each([
    ['an MP4 without a movie box', '/music/a.m4a', mp4(box('mdat', Buffer.alloc(8)))],
    ['an MP4 with a box of no size', '/music/a.m4a', mp4(Buffer.from('\0\0\0\x04free', 'latin1'))],
    ['an MP4 without a configuration', '/music/a.m4a', mp4(box('moov', box('trak')))],
    ['an MP4 that ends in the configuration', '/music/a.m4a', mp4(movie(alacBox(24, 96000))).subarray(0, -20)],
    ['a depth that ALAC does not have', '/music/a.m4a', mp4(movie(alacBox(8, 96000)))],
    ['no rate', '/music/a.m4a', mp4(movie(alacBox(24, 0)))],
    ['a CAF file without a cookie', '/music/a.caf', caf(chunk('data', Buffer.alloc(16), -1))],
    ['a CAF file whose cookie has a negative size', '/music/a.caf', caf(chunk('kuki', config(16, 44100), -1))],
    ['a CAF file with a short cookie', '/music/a.caf', caf(chunk('kuki', Buffer.alloc(8)))],
  ])('gives nothing for %s', async (_, name, content) => {
    expect(await read(name, content)).toBeUndefined();
  });
});
