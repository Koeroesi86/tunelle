// Needs the real network and ffmpeg: a stream over sockets, cut from its metadata and decoded, and one that is never decoded refused
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import fs from 'fs';
import path from 'path';
import http from 'http';
import type { AddressInfo } from 'net';
import { serveRadio } from './radio-protocol';

// the electron module is the only thing replaced: it says where the app is, so that the bundled ffmpeg is found
vi.mock('electron', () => ({ app: { isPackaged: false, getAppPath: () => path.join(__dirname, '..', '..', 'out'), getPath: () => '' } }));

const listen = (server: http.Server) => new Promise<number>((resolve) => server.listen(0, '127.0.0.1', () => resolve((server.address() as AddressInfo).port)));

const metadata = (text: string) => {
  const padded = Buffer.alloc(Math.ceil(Buffer.byteLength(text) / 16) * 16);
  padded.write(text);
  return Buffer.concat([Buffer.from([padded.length / 16]), padded]);
};

const mp3 = fs.readFileSync(path.join(__dirname, '..', '..', 'e2e', 'fixtures', 'mp3', '1-concert-a.mp3'));
const metaint = 4096;

/** The audio with the metadata of an ICY stream after each `metaint` bytes */
const withTitles = (audio: Buffer) =>
  Buffer.concat(
    Array.from({ length: Math.floor(audio.length / metaint) }, (_, index) => [
      audio.subarray(index * metaint, (index + 1) * metaint),
      metadata("StreamTitle='Artist - Song';"),
    ]).flat()
  );

/** The WAV that ffmpeg gives is of no set length, its header says the rate and the channels */
const rateOf = (wav: Buffer) => wav.readUInt32LE(24);

describe('serveRadio', () => {
  const titles: [string, string][] = [];
  const rates: [string, number][] = [];
  const resolved: Record<string, string> = {};
  const connections = { open: 0 };
  /** What each request of a station said about metadata */
  const seen: string[] = [];
  let station: http.Server;
  let stationUrl: string;
  const serve = (uuid: string, signal = new AbortController().signal) =>
    serveRadio(uuid, signal, {
      resolveStream: (id) => (resolved[id] ? Promise.resolve(resolved[id]) : Promise.reject(new Error('unknown station'))),
      onTitle: (id, title) => titles.push([id, title]),
      onSampleRate: (id, rate) => rates.push([id, rate]),
      onFailure: () => undefined,
    });

  beforeAll(async () => {
    station = http.createServer((request, response) => {
      if (request.url === '/icy') {
        response.writeHead(200, { 'content-type': 'audio/mpeg', 'icy-metaint': String(metaint) });
        response.end(withTitles(mp3));
        return;
      }
      if (request.url === '/plain') {
        response.writeHead(200, { 'content-type': 'audio/mpeg' });
        response.end(mp3);
        seen.push(String(request.headers['icy-metadata']));
        return;
      }
      if (request.url === '/text') {
        response.writeHead(200, { 'content-type': 'audio/mpeg' });
        response.end('not audio, and long enough to give ffmpeg something to refuse '.repeat(40));
        return;
      }
      if (request.url === '/moved') {
        response.writeHead(302, { location: '/plain' }).end();
        return;
      }
      if (request.url === '/loop') {
        response.writeHead(302, { location: '/loop' }).end();
        return;
      }
      if (request.url === '/endless') {
        connections.open += 1;
        response.writeHead(200, { 'content-type': 'audio/mpeg', 'icy-metaint': String(metaint) });
        const timer = setInterval(() => response.write(withTitles(mp3)), 5);
        response.on('close', () => {
          clearInterval(timer);
          connections.open -= 1;
        });
        return;
      }
      response.writeHead(404).end();
    });
    stationUrl = `http://127.0.0.1:${await listen(station)}`;
  });

  afterAll(() => {
    station.closeAllConnections();
    station.close();
  });

  it('serves the audio of an ICY stream decoded and without its metadata, and reports the title', async () => {
    resolved.icy = `${stationUrl}/icy`;

    const response = await serve('icy');
    const wav = Buffer.from(await response.arrayBuffer());

    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('audio/wav');
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(wav.toString('latin1', 0, 4)).toBe('RIFF');
    expect(titles).toContainEqual(['icy', 'Artist - Song']);
  });

  it('reports the sample rate of the decoded stream', async () => {
    resolved.plain = `${stationUrl}/plain`;
    rates.length = 0;

    const wav = Buffer.from(await (await serve('plain')).arrayBuffer());

    expect(rates).toEqual([['plain', 44100]]);
    expect(rateOf(wav)).toBe(44100);
  });

  it('answers 502 for a stream that ffmpeg does not decode', async () => {
    resolved.text = `${stationUrl}/text`;

    expect((await serve('text')).status).toBe(502);
  });

  it('asks the station for metadata', async () => {
    resolved.plain = `${stationUrl}/plain`;
    seen.length = 0;

    await (await serve('plain')).arrayBuffer();

    expect(seen).toEqual(['1']);
  });

  it('follows a redirect of the station', async () => {
    resolved.moved = `${stationUrl}/moved`;
    seen.length = 0;

    expect((await serve('moved')).status).toBe(200);
    expect(seen).toEqual(['1']);
  });

  it('answers 502 when the station redirects forever', async () => {
    resolved.loop = `${stationUrl}/loop`;

    expect((await serve('loop')).status).toBe(502);
  });

  it('streams the audio of a station that never ends and closes the station when the player cancels', async () => {
    resolved.endless = `${stationUrl}/endless`;

    const reader = (await serve('endless')).body?.getReader();
    const received: Buffer[] = [];
    while (Buffer.concat(received).length < 100_000) received.push(Buffer.from((await reader?.read())?.value ?? []));
    await reader?.cancel();

    expect(Buffer.concat(received).toString('latin1', 0, 4)).toBe('RIFF');
    await expect.poll(() => connections.open).toBe(0);
  });

  it('closes the station when the request is aborted', async () => {
    resolved.endless = `${stationUrl}/endless`;
    const abort = new AbortController();

    const reader = (await serve('endless', abort.signal)).body?.getReader();
    await reader?.read();
    abort.abort();

    await expect.poll(() => connections.open).toBe(0);
  });

  it('answers 502 when the stream is not available', async () => {
    resolved.gone = `${stationUrl}/gone`;

    expect((await serve('gone')).status).toBe(502);
  });

  it.each(['file:///etc/passwd', 'ftp://127.0.0.1/stream'])('answers 502 for the stream address %j that is not http', async (address) => {
    resolved.local = address;

    expect((await serve('local')).status).toBe(502);
  });

  it('answers 502 for a station the directory does not know', async () => {
    expect((await serve('unknown')).status).toBe(502);
  });

  it.each(['../secret', 'a b', 'x'.repeat(65), ''])('answers 404 for the invalid station %j', async (uuid) => {
    expect((await serve(uuid)).status).toBe(404);
  });
});
