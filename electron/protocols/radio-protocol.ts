import { openRadioStream } from './radio-proxy';
import type { RadioStreamDeps } from './radio-proxy';
import { errorMessage } from '@shared/utils/error-message';
import { stationUuidSchema } from '../schemas/routes';

/** A player that left the station did not see it fail */
export const reportFailure = (uuid: string, error: unknown, signal: AbortSignal, { onFailure }: RadioStreamDeps) => {
  if (signal.aborted) return;
  const reason = errorMessage(error);
  // the reason can carry text of the station: a line break in it would pass for a line of the log
  console.warn(`The station ${uuid.replace(/[\r\n]/g, '')} did not start: ${reason.replace(/[\r\n]/g, ' ')}`);
  onFailure(uuid, reason);
};

/** Plays a station: the audio as it arrives without the ICY metadata, and the connection to the station closes when the player cancels or aborts the request */
export const serveRadio = async (uuid: string, signal: AbortSignal, deps: RadioStreamDeps) => {
  if (!stationUuidSchema.safeParse(uuid).success) return new Response(undefined, { status: 404 });

  const abort = new AbortController();

  try {
    // the request may have ended already, which a listener that is added now would not hear
    const { contentType, audio } = await openRadioStream(uuid, AbortSignal.any([signal, abort.signal]), deps);
    const chunks = audio[Symbol.asyncIterator]();
    // a pull per chunk keeps the pace of the player, and a cancelled response destroys the stream: the upstream connection ends with it
    const body = new ReadableStream<Uint8Array>({
      pull: (controller) => chunks.next().then(({ done, value }) => (done ? controller.close() : controller.enqueue(value))),
      cancel: () => {
        audio.destroy();
        abort.abort();
      },
    });

    return new Response(body, { headers: { 'Content-Type': contentType, 'Cache-Control': 'no-store' } });
  } catch (error) {
    // a failed start has no body whose cancel would close the connection
    abort.abort();
    reportFailure(uuid, error, signal, deps);
    return new Response(undefined, { status: 502 });
  }
};
