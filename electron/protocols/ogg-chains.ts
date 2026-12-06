import { PassThrough, Readable, Transform, Writable, finished, pipeline } from 'stream';
import type { TransformCallback } from 'stream';
import { finished as ended } from 'stream/promises';
import { decodeStream } from './stream-decode';

const capture = Buffer.from('OggS');
/** The bytes of a page before its table of segment sizes, whose length is the last of them */
const headerBytes = 27;
/** The bit of the header type, byte 5, that marks the first page of a stream */
const firstPage = 2;

/** The length of the page at the start of the bytes, undefined while its header is not whole */
const pageLength = (bytes: Buffer) => {
  const table = headerBytes + bytes[headerBytes - 1];
  if (bytes.length < headerBytes || bytes.length < table) return undefined;

  return bytes.subarray(headerBytes, table).reduce((length, size) => length + size, table);
};

/** Cuts an Ogg stream into its chains, each a stream of its own that is written to `chains`: a first page after a page that is none starts one */
export class OggChainSplitter extends Writable {
  private pending = Buffer.alloc(0);

  private chain = new PassThrough();

  private opening = true;

  constructor(private readonly chains: PassThrough) {
    // not destroyed once it has finished: the last chain may not be read yet
    super({ autoDestroy: false });
    chains.write(this.chain);
  }

  override _write(chunk: Buffer, _encoding: BufferEncoding, callback: (error?: Error) => void) {
    this.pending = Buffer.concat([this.pending, chunk]);
    while (this.passNext());
    if (this.chain.writableNeedDrain) this.chain.once('drain', () => callback());
    else callback();
  }

  override _final(callback: (error?: Error) => void) {
    this.chain.end(this.pending);
    this.chains.end();
    callback();
  }

  override _destroy(error: Error | null, callback: (error?: Error | null) => void) {
    // without the error: a chain that no decoder reads yet has no listener for it
    this.chain.destroy();
    this.chains.destroy();
    callback(error);
  }

  /** Passes on the next page, or the bytes before it that are of no page; false when more bytes are needed */
  private passNext() {
    const start = this.pending.indexOf(capture);
    // the end of the bytes may be the start of the next marker
    if (start < 0) return this.passBytes(this.pending.length - capture.length + 1);
    if (start > 0) return this.passBytes(start);

    const length = pageLength(this.pending);
    if (length === undefined || this.pending.length < length) return false;

    this.openChain((this.pending[5] & firstPage) !== 0);
    return this.passBytes(length);
  }

  private openChain(first: boolean) {
    const starts = first && !this.opening;
    this.opening = first;
    if (!starts) return;

    this.chain.end();
    this.chain = new PassThrough();
    this.chains.write(this.chain);
  }

  private passBytes(length: number) {
    if (length <= 0) return false;

    this.chain.write(this.pending.subarray(0, length));
    this.pending = this.pending.subarray(length);
    return true;
  }
}

/** A WAV without its header, for the audio that goes on where that of another decoder ended */
class WavBody extends Transform {
  private header: Buffer | undefined = Buffer.alloc(0);

  override _transform(chunk: Buffer, _encoding: BufferEncoding, callback: TransformCallback) {
    if (!this.header) return callback(undefined, chunk);

    this.header = Buffer.concat([this.header, chunk]);
    const marker = this.header.indexOf('data');
    // the marker is followed by the size of the audio
    if (marker < 0 || this.header.length < marker + 8) return callback();

    const audio = this.header.subarray(marker + 8);
    this.header = undefined;
    callback(undefined, audio);
  }
}

/**
 * `decodeStream` for an Ogg stream, with a decoder for each chain, as one decoder does not take over new headers. The answer is one WAV:
 * the later chains get the rate and the channels of the first. See docs/app/decoder-sources.md
 */
export const decodeOggStream = async (head: Buffer, rest: Readable, encoder: string[], onSampleRate: (sampleRate: number) => void, codec: string | null) => {
  const chains = new PassThrough({ objectMode: true });
  const splitter = new OggChainSplitter(chains);
  const inputs: AsyncIterator<PassThrough, undefined> = chains[Symbol.asyncIterator]();
  splitter.write(head);
  rest.pipe(splitter);
  finished(rest, { writable: false }, (error) => error && splitter.destroy());

  const format: string[] = [];
  const decode = (input: Readable) =>
    decodeStream(
      Buffer.alloc(0),
      input,
      [...encoder, ...format],
      (sampleRate, channels) => {
        if (format.length) return;

        // `rematrix_maxval` mixes two channels to one at their level, else the float audio is 3 dB louder than they are
        format.push('-af', `aresample=rematrix_maxval=1:ochl=${channels}c`, '-ar', `${sampleRate}`);
        onSampleRate(sampleRate);
      },
      codec
    );

  const first = await inputs.next();
  if (first.done) throw new Error('The stream has no audio');
  const decoded = await decode(first.value).catch((error) => {
    rest.unpipe(splitter);
    throw error;
  });

  const output = new PassThrough();
  let playing: Readable = decoded;
  output.on('close', () => {
    playing.destroy();
    splitter.destroy();
    rest.destroy();
  });

  const join = async (input: PassThrough): Promise<void> => {
    playing.pipe(output, { end: false });
    await ended(playing);
    // a decoder that ended before its chain did gave up: the answer ends, and the player connects again
    if (!input.writableEnded) return void output.end();

    const next = await inputs.next();
    // a chain that no decoder takes ends the answer, as the player connects again
    const audio = next.done ? undefined : await decode(next.value).catch(() => undefined);
    if (next.done || !audio) return void output.end();

    const body = new WavBody();
    pipeline([audio, body], () => undefined);
    playing = body;
    if (output.destroyed) return void body.destroy();

    return join(next.value);
  };
  join(first.value).catch(() => output.destroy());

  return output;
};
