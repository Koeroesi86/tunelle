// The smallest Shorten writer that ffmpeg decodes: version 2, mono, 16 bit, the first order difference, no seek table. See e2e/fixtures/README.md
export const rate = 44100;
export const seconds = 3;
const blockSize = 256;
const amplitude = 0.125 * 32767;

/** The commands of the format */
const [diff1, quit, blockSizeChange, verbatim] = [1, 4, 5, 9];

export const toTone = (frequency: number) =>
  Int16Array.from({ length: rate * seconds }, (_, n) => Math.round(amplitude * Math.sin((2 * Math.PI * frequency * n) / rate)));

const lowBits = (k: number, value: number) => (k === 0 ? '' : (value & ((1 << k) - 1)).toString(2).padStart(k, '0'));
/** `value >> k` zeros, a 1 and the low k bits */
const ur = (k: number, value: number) => `${'0'.repeat(value >> k)}1${lowBits(k, value)}`;
const sr = (k: number, value: number) => ur(k + 1, value >= 0 ? 2 * value : -2 * value - 1);
/** A number that says how many low bits it has first */
const uint = (value: number) => {
  const k = value === 0 ? 0 : value.toString(2).length;
  return ur(2, k) + ur(k, value);
};

/** The canonical WAV header of the sound, which a Shorten file keeps as it is */
const toWavHeader = (bytes: number) => {
  const header = Buffer.alloc(44);
  header.write('RIFF', 0, 'latin1');
  header.writeUInt32LE(36 + bytes, 4);
  header.write('WAVEfmt ', 8, 'latin1');
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(rate, 24);
  header.writeUInt32LE(rate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36, 'latin1');
  header.writeUInt32LE(bytes, 40);
  return header;
};

/** The differences of a block, with the size of their code that fits their mean level */
const toBlock = (residuals: number[]) => {
  const mean = residuals.reduce((sum, residual) => sum + Math.abs(residual), 0) / residuals.length;
  const size = Math.floor(Math.log2(Math.max(1, mean)));
  return [ur(2, diff1), ur(3, size), ...residuals.map((residual) => sr(size, residual))].join('');
};

const toBytes = (bits: string) =>
  Buffer.from(Array.from({ length: Math.ceil(bits.length / 8) }, (_, index) => Number.parseInt(bits.slice(index * 8, index * 8 + 8).padEnd(8, '0'), 2)));

export const toShorten = (samples: Int16Array) => {
  // file type 5 (16 bit little endian), 1 channel, the block size, no LPC, no means, no bytes to skip
  const parameters = [5, 1, blockSize, 0, 0, 0].map(uint);
  const header = Array.from(toWavHeader(samples.length * 2), (byte) => ur(8, byte));
  const residuals = Array.from(samples, (sample, index) => sample - (samples[index - 1] ?? 0));
  const blocks = Array.from({ length: Math.ceil(samples.length / blockSize) }, (_, index) => {
    const block = residuals.slice(index * blockSize, (index + 1) * blockSize);
    const change = block.length < blockSize ? ur(2, blockSizeChange) + uint(block.length) : '';
    return change + toBlock(block);
  });
  const bits = [...parameters, ur(2, verbatim), ur(5, header.length), ...header, ...blocks, ur(2, quit)].join('');
  return Buffer.concat([Buffer.from('ajkg\x02', 'latin1'), toBytes(bits)]);
};
