import { PassThrough } from 'stream';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { damaged } from '../../shared/test-damaged-bytes';
import { propertyParameters } from '../../shared/test-properties';
import { OggChainSplitter } from './ogg-chains';

const page = (flags: number, segments: number[]) => {
  const header = Buffer.alloc(27);
  header.write('OggS');
  header[5] = flags;
  header[26] = segments.length;
  const body = Buffer.alloc(
    segments.reduce((length, size) => length + size, 0),
    1
  );
  return Buffer.concat([header, Buffer.from(segments), body]);
};

const segments = fc.array(fc.oneof(fc.constantFrom(0, 1, 255), fc.nat(255)), { maxLength: 4 });
const firstPages = fc.array(
  segments.map((sizes) => page(2, sizes)),
  { minLength: 1, maxLength: 2 }
);
const laterPages = fc.array(
  segments.map((sizes) => page(0, sizes)),
  { minLength: 1, maxLength: 3 }
);
/** The pages of a chain: its first pages, one for each of its streams, then the rest */
const chain = fc.tuple(firstPages, laterPages).map(([first, later]) => Buffer.concat([...first, ...later]));

/** Bytes between pages, the marker of a page and its start among them */
const noise = fc.oneof(
  fc.uint8Array({ maxLength: 60 }).map((bytes) => Buffer.from(bytes)),
  fc.constantFrom('O', 'Ogg', 'OggS').map((text) => Buffer.from(text))
);

const valid = Buffer.concat([page(2, [4]), page(0, [255, 3]), page(2, [2]), page(0, [1])]);

const anyStream = fc.oneof(
  fc.array(fc.oneof(chain, noise), { maxLength: 6 }).map((parts) => Buffer.concat(parts)),
  damaged(valid).map((bytes) => Buffer.from(bytes))
);

/** The length of every write but the last, which may be shorter */
const writeLength = fc.integer({ min: 1, max: 400 });

const cut = (stream: Buffer, length: number) =>
  Array.from({ length: Math.ceil(stream.length / length) }, (_, index) => stream.subarray(index * length, (index + 1) * length));

/** The chains that the splitter makes of these writes */
const split = async (writes: Buffer[]) => {
  const chains = new PassThrough({ objectMode: true });
  const splitter = new OggChainSplitter(chains);
  writes.forEach((part) => splitter.write(part));
  splitter.end();
  const found: Buffer[] = [];
  for await (const chain of chains) found.push(Buffer.concat(await chain.toArray()));
  return found;
};

const same = (found: Buffer[], expected: Buffer[]) =>
  found.length === expected.length && found.every((bytes, index) => Buffer.compare(bytes, expected[index]) === 0);

describe('OggChainSplitter with any bytes', () => {
  it('passes on every byte once and in order, in the same chains however the stream is cut', async () => {
    await fc.assert(
      fc.asyncProperty(anyStream, writeLength, async (stream, length) => {
        const whole = await split([stream]);
        const pieces = await split(cut(stream, length));

        expect(Buffer.compare(Buffer.concat(pieces), stream)).toBe(0);
        expect(same(pieces, whole)).toBe(true);
      }),
      propertyParameters
    );
  });

  it('makes the chains of a valid stream those that it was made of', async () => {
    await fc.assert(
      fc.asyncProperty(fc.array(chain, { minLength: 1, maxLength: 4 }), writeLength, async (made, length) => {
        expect(same(await split(cut(Buffer.concat(made), length)), made)).toBe(true);
      }),
      propertyParameters
    );
  });
});
