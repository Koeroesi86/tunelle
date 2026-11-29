import { createServer, type IncomingMessage, type ServerResponse } from 'http';
import { drawCover, writeFlac } from '../../scripts/screenshots/screenshot-media';

const show = { identifier: 'farfield2024-05-01', title: 'Far Field Live', creator: 'Far Field', date: '2024-05-01T00:00:00Z' };

const cover = drawCover({
  sky: [
    [20, 24, 82],
    [214, 110, 110],
  ],
  sun: [250, 210, 140],
  ground: [
    [30, 60, 70],
    [8, 16, 24],
  ],
  shape: 'waves',
});

/**
 * The Internet Archive of one show of the Live Music Archive, which has one FLAC track, a sine of 440 Hz. The app is pointed to it with
 * TUNELLE_ARCHIVE_URL; `sent` lists the files that were downloaded whole
 */
export const startArchive = (seconds = 30) => {
  const file = writeFlac({ seconds, frequency: 440, cover: Buffer.alloc(0), tags: { TITLE: 'Archive Tone' } });
  const tracks = [{ name: 'farfield-01.flac', format: 'Flac', title: 'Archive Tone', track: '1', length: String(seconds) }];

  const answers = new Map<string, object>([
    ['/advancedsearch.php', { response: { numFound: 1, docs: [show] } }],
    [`/metadata/${show.identifier}`, { metadata: show, files: tracks }],
    [`/metadata/${show.identifier}/metadata`, { result: { title: show.title, collection: ['FarField', 'etree'] } }],
    ['/metadata/FarField/metadata', { result: { title: 'Far Field', rights: '<p>No commercial gain may be sought.</p>' } }],
  ]);
  const files = new Map([
    [`/download/${show.identifier}/farfield-01.flac`, { type: 'audio/flac', body: file }],
    [`/services/img/${show.identifier}`, { type: 'image/png', body: cover }],
  ]);

  const sent: string[] = [];

  const answer = (request: IncomingMessage, response: ServerResponse) => {
    const { pathname } = new URL(request.url ?? '/', 'http://archive.test');
    const held = files.get(pathname);
    if (held) {
      response.once('finish', () => sent.push(pathname));
      return response.writeHead(200, { 'content-type': held.type, 'content-length': held.body.length }).end(held.body);
    }

    const body = answers.get(pathname);
    if (!body) return response.writeHead(404).end();

    return response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(body));
  };

  const server = createServer(answer);

  return new Promise<{ url: string; sent: string[]; close: () => void }>((done) =>
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      done({
        url: `http://127.0.0.1:${typeof address === 'object' ? address?.port : 0}`,
        sent,
        close: () => (server.close(), server.closeAllConnections()),
      });
    })
  );
};
