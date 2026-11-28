import { PassThrough, Readable } from 'stream';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { OggChainSplitter, decodeOggStream } from './ogg-chains';
import { decodeStream } from './stream-decode';

vi.mock('./stream-decode', () => ({ decodeStream: vi.fn() }));

/** A page of one segment, with the first-page bit when it opens a stream */
const page = (body: string, first = false) => {
  const header = Buffer.alloc(28);
  header.write('OggS');
  header[5] = first ? 2 : 0;
  header[26] = 1;
  header[27] = body.length;
  return Buffer.concat([header, Buffer.from(body)]);
};

const read = async (stream: Readable) => {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(Buffer.from(chunk));
  return Buffer.concat(chunks);
};

/** The chains that the splitter makes of these writes */
const split = async (writes: Buffer[]) => {
  const chains = new PassThrough({ objectMode: true });
  const splitter = new OggChainSplitter(chains);
  writes.forEach((part) => splitter.write(part));
  splitter.end();
  const found: Buffer[] = [];
  for await (const chain of chains) found.push(await read(chain));
  return found;
};

describe('OggChainSplitter', () => {
  // two first pages at the start are the streams of one chain
  const one = [page('video', true), page('audio', true), page('more')];
  const two = [page('next', true), page('sound')];

  it.each([
    { name: 'whole', size: 1000 },
    { name: 'in pieces that cut the headers', size: 7 },
  ])('starts a chain at a first page that follows another page, with the bytes $name', async ({ size }) => {
    const stream = Buffer.concat([...one, ...two]);
    const writes = Array.from({ length: Math.ceil(stream.length / size) }, (_, index) => stream.subarray(index * size, (index + 1) * size));

    expect(await split(writes)).toEqual([Buffer.concat(one), Buffer.concat(two)]);
  });

  it('keeps bytes that are of no page, and a page that the end cuts, where they are', async () => {
    const stream = Buffer.concat([page('audio', true), Buffer.from('noise'), page('more'), page('cut').subarray(0, 29)]);

    expect(await split([stream])).toEqual([stream]);
  });
});

/** The WAV a decoder gives for a chain: a header and the audio */
const wav = (audio: string) => Buffer.concat([Buffer.from('RIFF....data....'), Buffer.from(audio)]);

describe('decodeOggStream', () => {
  const chains = [Buffer.concat([page('first', true), page('a')]), Buffer.concat([page('second', true), page('b')])];
  const inputs: Buffer[] = [];
  /** A decoder that reads its chain and answers with `audio-<n>` */
  const decoder: typeof decodeStream = async (_head, input, _encoder, onFormat) => {
    const index = inputs.push(Buffer.alloc(0)) - 1;
    const audio = new PassThrough();
    onFormat(index ? 22050 : 44100, index ? 2 : 1);
    void read(input).then((bytes) => {
      inputs[index] = bytes;
      audio.end(wav(`audio-${index}`));
    });
    return audio;
  };
  const decode = (rest: Readable, onSampleRate = vi.fn()) => decodeOggStream(chains[0], rest, ['-c:a', 'pcm_f32le'], onSampleRate);

  beforeEach(() => {
    inputs.length = 0;
    vi.mocked(decodeStream).mockReset().mockImplementation(decoder);
  });

  it('decodes each chain with a decoder of its own, into one WAV in the format of the first', async () => {
    const onSampleRate = vi.fn();
    const audio = await decode(Readable.from([chains[1]]), onSampleRate);

    expect((await read(audio ?? Readable.from([]))).toString()).toBe(`${wav('audio-0')}audio-1`);
    expect(inputs).toEqual(chains);
    expect(vi.mocked(decodeStream).mock.calls[1][2]).toEqual(['-c:a', 'pcm_f32le', '-af', 'aresample=rematrix_maxval=1:ochl=1c', '-ar', '44100']);
    expect(onSampleRate).toHaveBeenCalledExactlyOnceWith(44100);
  });

  it('gives nothing when the first chain does not decode, and leaves the rest to the caller', async () => {
    vi.mocked(decodeStream).mockResolvedValue(undefined);
    const rest = new PassThrough();
    const unpipe = vi.spyOn(rest, 'unpipe');

    expect(await decode(rest)).toBeUndefined();
    expect(unpipe).toHaveBeenCalled();
    expect(rest.destroyed).toBe(false);
  });

  it('ends the answer when a later chain does not decode, and lets go of the station', async () => {
    vi.mocked(decodeStream).mockImplementationOnce(decoder).mockResolvedValueOnce(undefined);
    const rest = new PassThrough();
    rest.write(chains[1]);
    const audio = await decode(rest);

    expect((await read(audio ?? Readable.from([]))).toString()).toBe(`${wav('audio-0')}`);
    await vi.waitFor(() => expect(rest.destroyed).toBe(true));
  });

  it('ends the answer when a decoder ends before its chain does', async () => {
    vi.mocked(decodeStream).mockImplementationOnce(async (_head, _input, _encoder, onFormat) => {
      onFormat(44100, 1);
      return Readable.from([wav('short')]);
    });
    const rest = new PassThrough();
    const audio = await decode(rest);

    expect((await read(audio ?? Readable.from([]))).toString()).toBe(`${wav('short')}`);
    await vi.waitFor(() => expect(rest.destroyed).toBe(true));
  });

  it('stops the playing decoder and the station when the player leaves', async () => {
    const decoded = new PassThrough();
    vi.mocked(decodeStream).mockResolvedValue(decoded);
    const rest = new PassThrough();
    const audio = await decode(rest);

    audio?.destroy();

    await vi.waitFor(() => expect([decoded.destroyed, rest.destroyed]).toEqual([true, true]));
  });

  it('stops the answer when the station breaks off', async () => {
    vi.mocked(decodeStream).mockImplementation(async (_head, input) => {
      const decoded = new PassThrough();
      input.on('close', () => decoded.destroy());
      input.resume();
      return decoded;
    });
    const rest = new PassThrough();
    const audio = await decode(rest);

    rest.destroy();

    await vi.waitFor(() => expect(audio?.destroyed).toBe(true));
  });
});
