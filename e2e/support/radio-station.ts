import type { IncomingMessage, ServerResponse } from 'http';
import { startDirectory } from '../../scripts/screenshots/screenshot-fixtures';
import { writeFlac } from '../../scripts/screenshots/screenshot-media';

/** Sent at once, so playback starts promptly; the rest follows in real time */
const burstSeconds = 3;

interface ToneConnection {
  frequency: number;
  /** 2 when not given */
  channels?: 1 | 2;
}

/**
 * A station directory whose stations stream a sine, with the pitch and the channels of each connection in turn (the last one stays), so what is heard says
 * which connection plays. A stream ends after `seconds`. `drop` breaks the open connections, `stall` keeps them open and sends nothing more
 */
export const startToneStations = async (tones: ToneConnection[], seconds = 60) => {
  const files = tones.map((tone) => writeFlac({ ...tone, seconds, cover: Buffer.alloc(0), tags: {} }));
  const open = new Map<ServerResponse, NodeJS.Timeout>();
  let connections = 0;

  const station = (_request: IncomingMessage, response: ServerResponse) => {
    const file = files[Math.min(connections, files.length - 1)];
    const second = Math.ceil(file.length / seconds);
    const started = Date.now();
    let sent = second * burstSeconds;
    connections += 1;
    response.writeHead(200, { 'content-type': 'audio/flac' });
    response.write(file.subarray(0, sent));
    // by the clock and not by the count of timers, as a timer that is late each time would leave a long stream behind
    const pace = setInterval(() => {
      const due = second * (burstSeconds + Math.floor((Date.now() - started) / 1000));
      if (due <= sent) return;

      response.write(file.subarray(sent, due));
      sent = due;
    }, 250);
    open.set(response, pace);
    response.on('close', () => clearInterval(pace));
  };

  return {
    ...(await startDirectory(station)),
    connections: () => connections,
    drop: () => open.forEach((_, response) => response.destroy()),
    stall: () => open.forEach((pace) => clearInterval(pace)),
  };
};
