import http from 'http';
import https from 'https';
import { PassThrough, pipeline } from 'stream';
import { IcyMetadataStripper } from './icy-metadata';
import { completeStreamFormat, detectStreamFormat } from './stream-format';
import { toEncoder } from './pcm-encoder';
import { decodeStream, peekStream } from './stream-decode';
import { decodeOggStream } from './ogg-chains';

export interface RadioStreamDeps {
  /** The address of the stream of a station */
  resolveStream: (uuid: string) => Promise<string>;
  onTitle: (uuid: string, title: string, streamUrl?: string) => void;
  /** The sample rate of the audio of a station, found in the start of its stream */
  onSampleRate: (uuid: string, sampleRate: number) => void;
  /** Why a station did not start, for the player to show */
  onFailure: (uuid: string, error: string) => void;
}

const maxRedirects = 5;
/** A station that sends nothing for this long, while connecting or while playing, is cut off, so the player asks it again instead of waiting on a stream that hangs */
const idleTimeout = 20_000;

/** Not `fetch`: the undici of Node asserts in its parser when a station closes the socket while the body is paused, and that error is thrown from the socket where nothing can catch it */
export const openUpstream = (address: string, signal: AbortSignal, redirects = maxRedirects): Promise<http.IncomingMessage> =>
  new Promise((resolve, reject) => {
    const url = new URL(address);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') {
      reject(new Error('The stream is not an http address'));
      return;
    }
    const request = (url.protocol === 'https:' ? https : http).get(url, {
      headers: { 'Icy-MetaData': '1', 'User-Agent': 'Tunelle' },
      signal,
      timeout: idleTimeout,
    });
    request.on('timeout', () => request.destroy(new Error('The stream sent nothing')));
    // an error after the answer ends the audio through the pipeline, and never reaches the main process unhandled
    request.on('error', reject);
    request.on('response', (response) => {
      const location = response.headers.location;
      const status = response.statusCode ?? 0;
      const redirected = status >= 300 && status < 400 && location;
      // a bad address would throw from this listener, where nothing catches it
      if (redirected && !URL.canParse(location, url)) {
        response.resume();
        reject(new Error('The stream redirected to a bad address'));
        return;
      }
      if (redirected) {
        response.resume();
        resolve(
          redirects > 0 ? openUpstream(new URL(location, url).href, signal, redirects - 1) : Promise.reject(new Error('The stream redirected too often'))
        );
        return;
      }
      if (status < 200 || status >= 300) {
        response.resume();
        reject(new Error(`The stream answered ${status}`));
        return;
      }
      resolve(response);
    });
  });

/** The audio of a station without its ICY metadata, whose titles go to `onTitle` and whose sample rate goes to `onSampleRate`; aborting the signal closes the upstream connection */
export const openRadioStream = async (uuid: string, signal: AbortSignal, { resolveStream, onTitle, onSampleRate }: RadioStreamDeps) => {
  const upstream = await openUpstream(await resolveStream(uuid), signal);

  const metaint = Number(upstream.headers['icy-metaint']);
  // the stripper counts down in whole bytes: a fraction has it loop on a chunk until the memory is full
  const strippers =
    Number.isSafeInteger(metaint) && metaint > 0 ? [new IcyMetadataStripper(metaint, (title, streamUrl) => onTitle(uuid, title, streamUrl))] : [];
  // one pipeline: destroying the audio ends every stage, and the abort of the upstream is an end, not an unhandled error that opens an error dialog and holds the app
  const clean = new PassThrough();
  pipeline([upstream, ...strippers, clean], () => undefined);

  // a station no decoder takes ends here: destroying `clean` ends the pipeline and with it the connection, which keeps sending until it is closed
  try {
    // every station goes to ffmpeg, which finds the format itself; one that none of the decoders takes is an error, never played as it comes. See docs/app/decoder-sources.md
    const head = await peekStream(clean, completeStreamFormat);
    // a stream that was aborted has ended: ffmpeg would wait on it for ever
    signal.throwIfAborted();
    const format = detectStreamFormat(head);
    // an Ogg station can start new chains, each with headers of its own
    const decode = head.toString('latin1', 0, 4) === 'OggS' ? decodeOggStream : decodeStream;
    // a stream with no known format is float, as lossy audio is
    const audio = await decode(
      head,
      clean,
      toEncoder(format ?? { codec: null, bitDepth: null }, !format),
      (sampleRate) => onSampleRate(uuid, sampleRate),
      format?.codec ?? null
    );

    return { contentType: 'audio/wav', audio };
  } catch (error) {
    clean.destroy();
    throw error;
  }
};
