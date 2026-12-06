import { spawn } from 'child_process';
import { PassThrough, Readable, Transform, finished, pipeline } from 'stream';
import type { TransformCallback } from 'stream';
import type { Decoder } from './ffmpeg-program';
import { decodersFor } from './decoders-for-codec';
import { noteFailure, noteFallback } from './decode-fallback';
import { inputSafety } from '../services/ffmpeg/ffmpeg-safety';
import { launch } from '../services/ffmpeg/host-launch';
import { OverscaleGuard } from './overscale-guard';

/** The start of a stream that is read to find its format; a stream that shows none by then is not decoded */
const searchedBytes = 64 * 1024;
/** A stream that is slow and shows no format by then plays as it is, so a station of an unknown format does not wait for the bytes */
const searchedTime = 2000;

/** The bytes read with `peekStream` and then the rest of the stream, which an `unshift` cannot give once the stream has ended */
export const replay = (head: Buffer, rest: Readable) =>
  Readable.from(
    (async function* () {
      yield head;
      yield* rest;
    })()
  );

/** Reads the start of a stream until `found` knows the answer, or enough is read, or it took `searchedTime`, or the stream ends. The bytes returned are no longer in the stream: `unshift` them back, or hand them to `decodeStream` */
export const peekStream = (stream: Readable, found: (head: Buffer) => unknown) =>
  new Promise<Buffer>((resolve) => {
    const chunks: Buffer[] = [];
    const timer = setTimeout(() => finish(), searchedTime);
    const finish = () => {
      clearTimeout(timer);
      stream.off('data', onData);
      stream.off('end', finish);
      stream.off('close', finish);
      stream.pause();
      resolve(Buffer.concat(chunks));
    };
    const onData = (chunk: Buffer) => {
      chunks.push(chunk);
      const head = Buffer.concat(chunks);
      if (found(head) !== undefined || head.length >= searchedBytes) finish();
    };
    stream.on('data', onData);
    stream.once('end', finish);
    stream.once('close', finish);
  });

/** Passes the WAV on and tells `onStart` its rate (bytes 24 to 27 of the header) and channels (22 and 23) once the first 28 bytes are there: the decoder has started */
class WavStart extends Transform {
  private started = false;
  private head = Buffer.alloc(0);

  constructor(private readonly onStart: (header: Buffer | undefined) => void) {
    super();
  }

  private start(header: Buffer | undefined) {
    this.started = true;
    this.onStart(header);
  }

  private inspect(chunk: Buffer) {
    if (this.started) return;
    this.head = Buffer.concat([this.head, chunk]);
    const notWav = this.head.length >= 4 && this.head.toString('latin1', 0, 4) !== 'RIFF';
    if (this.head.length >= 28 || notWav) this.start(notWav ? undefined : this.head);
  }

  override _transform(chunk: Buffer, _encoding: BufferEncoding, callback: TransformCallback) {
    this.inspect(chunk);
    callback(undefined, chunk);
  }
}

/** Keeps what went to a decoder until it gives audio, so the next decoder can be given the same bytes */
class Recorder extends Transform {
  recording = true;

  constructor(private readonly kept: Buffer[]) {
    super();
  }

  override _transform(chunk: Buffer, _encoding: BufferEncoding, callback: TransformCallback) {
    if (this.recording) this.kept.push(chunk);
    callback(undefined, chunk);
  }
}

/** One decoder: from `pipe:0` to a WAV of no set length on `pipe:1`; rejects when it gives no audio. `sent` holds the bytes it was given until it started */
const decodeWith = (decoder: Decoder, sent: Buffer[], rest: Readable, encoder: string[], onFormat: (sampleRate: number, channels: number) => void) =>
  new Promise<Readable>((resolve, reject) => {
    const child = spawn(
      ...launch(
        decoder.ffmpeg,
        // `buffer` drops an MP3 frame that refers to data it does not have, as after a splice, in place of playing it as noise
        [
          '-v',
          'error',
          '-fflags',
          '+bitexact',
          '-err_detect',
          'buffer',
          ...inputSafety(),
          '-i',
          'pipe:0',
          '-map',
          '0:a:0',
          '-map_metadata',
          '-1',
          ...encoder,
          '-f',
          'wav',
          'pipe:1',
        ],
        decoder.host
      ),
      { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true }
    );
    const audio = new PassThrough();
    const errors: Buffer[] = [];
    const recorder = new Recorder(sent);
    let started = false;

    const fail = (error: Error) => {
      if (started) return;
      started = true;
      rest.unpipe(recorder);
      reject(error);
    };

    // only what ends the decode before its audio is told: a station that goes on for days would fill the memory with the rest
    child.stderr.on('data', (chunk: Buffer) => !started && errors.push(chunk));
    // ffmpeg that ends first closes its input: the writing of the rest is an end, not an error of the app
    child.stdin.on('error', () => undefined);
    recorder.on('error', () => undefined);
    child.on('error', fail);
    child.on('close', (code) => fail(new Error(`ffmpeg gave no audio (${code}): ${Buffer.concat(errors).toString().trim()}`)));
    // not the default SIGTERM: ffmpeg that waits for input stays after it on Linux. See docs/app/playback-failures.md
    const stop = () => child.kill('SIGKILL');
    audio.on('close', () => {
      stop();
      rest.destroy();
    });
    // an input that fails or is destroyed never ends ffmpeg's: `finished` also tells of one that did so before this call
    finished(rest, { writable: false }, (error) => error && stop());

    const wavStart = new WavStart((header) => {
      started = true;
      sent.length = 0;
      recorder.recording = false;
      if (header) onFormat(header.readUInt32LE(24), header.readUInt16LE(22));
      resolve(audio);
    });
    // only float audio can go over full scale
    const guards = encoder.includes('pcm_f32le') ? [new OverscaleGuard()] : [];
    pipeline([child.stdout, wavStart, ...guards, audio], () => undefined);
    child.stdin.write(Buffer.concat(sent));
    rest.pipe(recorder).pipe(child.stdin);
  });

/**
 * Decodes an encoded stream into a WAV of no set length. A decoder that fails before its first audio is followed by the next one, given the bytes the first had;
 * once there is audio there is no second attempt. Rejects when every decoder failed, so the stream is never played as it is. See docs/app/decoder-sources.md
 */
export const decodeStream = async (
  head: Buffer,
  rest: Readable,
  encoder: string[],
  onFormat: (sampleRate: number, channels: number) => void,
  codec: string | null
) => {
  const available = await decodersFor(codec);
  const subject = { codec, track: 'radio stream' };
  const attempt = async (index: number, sent: Buffer): Promise<Readable> => {
    const kept = [sent];
    const failure = await decodeWith(available[index], kept, rest, encoder, onFormat).then(
      (audio) => audio,
      (error: Error) => error
    );
    if (!(failure instanceof Error)) return failure;

    // a stream that is gone can not be given to another decoder
    if (index === available.length - 1 || rest.destroyed) {
      noteFailure(subject, available.slice(0, index + 1), failure.message);
      throw failure;
    }
    noteFallback(subject, available[index], failure.message);
    return attempt(index + 1, Buffer.concat(kept));
  };
  return attempt(0, head);
};
