import fs from 'fs';
import path from 'path';
import { readBytes } from './read-bytes';

type Handle = fs.promises.FileHandle;

/** The part of the file that holds the configuration: the `moov` box of an MP4, the `kuki` chunk of a CAF file */
interface Part {
  position: number;
  length: number;
}

/** The start of the `alac` box that holds the configuration: its size of 36, its name, its version and flags */
const boxStart = Buffer.from('\0\0\0\x24alac\0\0\0\0', 'latin1');

const maxPartLength = 32 * 1024 * 1024;

const bitDepths = [16, 20, 24, 32];

/** A box of an MP4 file: its size, which counts its header, then its name; a size of 1 puts the real one after the name, 0 goes to the end */
const findMovie = async (handle: Handle, position: number): Promise<Part | undefined> => {
  const header = await readBytes(handle, 16, position);
  if (header.length < 8) return undefined;
  const short = header.readUInt32BE(0);
  const long = short === 1 && header.length === 16;
  const size = long ? Number(header.readBigUInt64BE(8)) : short;
  if (header.toString('latin1', 4, 8) === 'moov') return { position, length: size || maxPartLength };
  if (size < 8 || !Number.isSafeInteger(position + size)) return undefined;
  return findMovie(handle, position + size);
};

/** A chunk of a CAF file: its name, its size in 8 bytes without the header, then its content */
const findCookie = async (handle: Handle, position: number): Promise<Part | undefined> => {
  const header = await readBytes(handle, 12, position);
  if (header.length < 12) return undefined;
  const size = Number(header.readBigInt64BE(4));
  if (header.toString('latin1', 0, 4) === 'kuki') return { position: position + 12, length: size };
  if (size < 0 || !Number.isSafeInteger(position + 12 + size)) return undefined;
  return findCookie(handle, position + 12 + size);
};

const readPart = async (handle: Handle, part: Part | undefined) => {
  if (!part || part.length < 0) return undefined;
  return readBytes(handle, Math.min(part.length, maxPartLength), part.position);
};

/** The depth and the rate of the 24 bytes of an ALACSpecificConfig, undefined when they are not one */
const parseConfig = (config: Buffer) => {
  if (config.length < 24) return undefined;
  const bitsPerSample = config.readUInt8(5);
  const sampleRate = config.readUInt32BE(20);
  return bitDepths.includes(bitsPerSample) && sampleRate > 0 ? { bitsPerSample, sampleRate } : undefined;
};

const readMp4Config = async (handle: Handle) => {
  const movie = await readPart(handle, await findMovie(handle, 0));
  const found = movie?.indexOf(boxStart) ?? -1;
  return found < 0 ? undefined : parseConfig((movie ?? Buffer.alloc(0)).subarray(found + boxStart.length));
};

/** The cookie holds the configuration alone, as Apple writes it, or in its `alac` box, as ffmpeg does */
const readCafConfig = async (handle: Handle) => {
  const cookie = await readPart(handle, await findCookie(handle, 8));
  if (!cookie) return undefined;
  const found = cookie.indexOf(boxStart);
  return parseConfig(found < 0 ? cookie : cookie.subarray(found + boxStart.length));
};

/** The depth and the rate of an ALAC file from its own configuration, in MP4 or CAF. See docs/app/decoder-formats.md */
export const readAlacConfig = async (fileName: string) => {
  const handle = await fs.promises.open(fileName, 'r');
  try {
    return await (path.extname(fileName).toLowerCase() === '.caf' ? readCafConfig(handle) : readMp4Config(handle));
  } finally {
    await handle.close();
  }
};
