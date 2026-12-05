import { beforeEach, describe, expect, it, vi } from 'vitest';
import { serveSource, serveSourceAlbum, serveSourceCredit } from './source-protocol';
import { arrivalOf } from './decoded-track';
import { downloadSource, stalled } from './source-download';
import { servePlayable } from './serve-track';
import { downloadedFormat } from './source-format';
import { isHeld } from './held-files';
import { request as httpsRequest } from 'node:https';
import type { IncomingMessage } from 'node:http';
import { createServices } from '../services/sources/services';

vi.mock('node:https', () => ({ request: vi.fn() }));
vi.mock('./decoded-track', () => ({ arrivalOf: vi.fn() }));
vi.mock('./source-download', () => ({ downloadSource: vi.fn(), stalled: Symbol('stalled') }));
vi.mock('./serve-track', () => ({ servePlayable: vi.fn() }));
vi.mock('./source-format', () => ({ downloadedFormat: vi.fn() }));

const serverId = '5f6a1c1e-7d1c-4c3e-9d3b-2f7a7f0a1b11';
const path = `subsonic:${serverId}:song:1`;
const client = { stream: vi.fn(), cover: vi.fn(), tracksOf: vi.fn() };
const playerOf = vi.fn();
const sources = { playerOf };
const ask = (headers: Record<string, string> = {}, query = '') => new Request(`tunelle://app/source/audio${query}`, { headers });

describe('serveSource', () => {
  beforeEach(() => {
    vi.mocked(downloadSource).mockReset();
    vi.mocked(servePlayable).mockReset().mockResolvedValue(new Response('wav'));
    client.stream.mockReset().mockResolvedValue(new Response('audio', { status: 206 }));
    client.cover.mockReset().mockResolvedValue(new Response('cover'));
    playerOf.mockReset().mockResolvedValue(client);
    vi.mocked(downloadedFormat).mockReset().mockResolvedValue({ codec: 'ALAC', bitDepth: 24 });
  });

  it('plays the track of a server with the range of the request', async () => {
    const request = ask({ range: 'bytes=10-' });

    const response = await serveSource('audio', path, request, sources);

    expect(playerOf).toHaveBeenCalledWith(serverId);
    expect(client.stream).toHaveBeenCalledWith('song:1', 'bytes=10-', request.signal);
    expect(response.status).toBe(206);
  });

  it('plays from the start when the request has no range', async () => {
    await serveSource('audio', path, ask(), sources);

    expect(client.stream).toHaveBeenCalledWith('song:1', undefined, expect.any(AbortSignal));
  });

  it('downloads a track in a codec that ffmpeg decodes and serves it like a file of the library', async () => {
    vi.mocked(downloadSource).mockResolvedValue('/temp/track.src');
    const request = ask({}, '?codec=M4A');

    expect(await (await serveSource('audio', path, request, sources)).text()).toBe('wav');
    expect(downloadSource).toHaveBeenCalledWith(path, client, 'song:1', request.signal);
    expect(servePlayable).toHaveBeenCalledWith({ path: '/temp/track.src', codec: 'ALAC', bitDepth: 24 }, request);
    expect(downloadedFormat).toHaveBeenCalledWith('/temp/track.src');
    expect(client.stream).not.toHaveBeenCalled();
  });

  it('takes the place in the queue of the decodes before the download, which may end after a later one', async () => {
    const places: unknown[] = [];
    vi.mocked(downloadSource).mockImplementation(async () => {
      places.push(...vi.mocked(arrivalOf).mock.calls.at(-1)!);
      return undefined;
    });
    const request = ask({}, '?codec=ALAC');

    await serveSource('audio', path, request, sources);

    expect(places).toEqual([request.signal]);
  });

  it('holds the downloaded file until its answer has been read', async () => {
    vi.mocked(downloadSource).mockResolvedValue('/temp/held.src');
    vi.mocked(downloadedFormat).mockImplementation(async (file) => ({ codec: isHeld(file) ? 'ALAC' : null, bitDepth: 16 }));

    const response = await serveSource('audio', path, ask({}, '?codec=ALAC'), sources);

    expect(servePlayable).toHaveBeenCalledWith(expect.objectContaining({ codec: 'ALAC' }), expect.anything());
    expect(isHeld('/temp/held.src')).toBe(true);
    await response.text();
    await vi.waitFor(() => expect(isHeld('/temp/held.src')).toBe(false));
  });

  it.each(['ALAC', 'AAC', 'APE', 'wv', 'aif', 'aifc', 'dsf', 'dff', 'm4a', 'mov,mp4,m4a', 'mka', 'wavpack', 'pcm'])(
    'downloads a track that a server names %s',
    async (codec) => {
      await serveSource('audio', path, ask({}, `?codec=${codec}`), sources);

      expect(downloadSource).toHaveBeenCalled();
    }
  );

  it('plays the stream of the server when the download fails', async () => {
    vi.mocked(downloadSource).mockResolvedValue(undefined);

    await serveSource('audio', path, ask({}, '?codec=ALAC'), sources);

    expect(client.stream).toHaveBeenCalledWith('song:1', undefined, expect.any(AbortSignal));
  });

  it('answers 502 for a server that went silent in the download, without asking for its stream', async () => {
    vi.mocked(downloadSource).mockResolvedValue(stalled);

    const response = await serveSource('audio', path, ask({}, '?codec=ALAC'), sources);

    expect(response.status).toBe(502);
    expect(client.stream).not.toHaveBeenCalled();
  });

  it('leaves a codec that ffmpeg does not decode to Chromium', async () => {
    await serveSource('audio', path, ask({}, '?codec=SPEEX'), sources);

    expect(downloadSource).not.toHaveBeenCalled();
    expect(client.stream).toHaveBeenCalled();
  });

  it('gives the cover of a track', async () => {
    const response = await serveSource('cover', `subsonic:${serverId}:al-1`, ask(), sources);

    expect(client.cover).toHaveBeenCalledWith('al-1', expect.any(AbortSignal));
    expect(await response.text()).toBe('cover');
  });

  it('lets the page keep a cover for a day and not an answer that is an error', async () => {
    const kept = await serveSource('cover', `subsonic:${serverId}:al-1`, ask(), sources);
    client.cover.mockResolvedValue(new Response('slow down', { status: 429 }));
    const refused = await serveSource('cover', `subsonic:${serverId}:al-2`, ask(), sources);

    expect(kept.headers.get('Cache-Control')).toBe('private, max-age=86400');
    expect(refused.status).toBe(429);
    expect(refused.headers.get('Cache-Control')).toBe('no-store');
  });

  it('answers 502 when the server does not answer for a cover', async () => {
    client.cover.mockRejectedValue(new Error('gone'));

    const response = await serveSource('cover', `subsonic:${serverId}:al-1`, ask(), sources);

    expect(response.status).toBe(502);
    expect(response.headers.get('Cache-Control')).toBe('no-store');
  });

  it.each([null, '', '/music/a.flac', 'radio:abc', 'subsonic:not-a-server:1', `tidal:${serverId}:1`])(
    'is not found for the path %j, and no server is asked',
    async (bad) => {
      expect((await serveSource('audio', bad, ask(), sources)).status).toBe(404);
      expect(playerOf).not.toHaveBeenCalled();
    }
  );

  it('is not found for a server that the user has not added', async () => {
    playerOf.mockResolvedValue(undefined);

    expect((await serveSource('audio', path, ask(), sources)).status).toBe(404);
    expect(client.stream).not.toHaveBeenCalled();
  });

  it('is a bad gateway when the server does not answer, and does not throw into the main process', async () => {
    client.stream.mockRejectedValue(new Error('music.example.com did not answer'));
    client.cover.mockRejectedValue(new Error('self signed certificate'));

    expect((await serveSource('audio', path, ask(), sources)).status).toBe(502);
    expect((await serveSource('cover', path, ask(), sources)).status).toBe(502);
  });

  it('does not fetch a cover that was asked for no more while it waited for its turn', async () => {
    const answers: ((response: Response) => void)[] = [];
    client.cover.mockImplementation(() => new Promise((resolve) => answers.push(resolve)));
    const asked = Array.from({ length: 8 }, (_, index) => {
      const controller = new AbortController();
      const response = serveSource(
        'cover',
        `subsonic:${serverId}:al-${index}`,
        new Request('tunelle://app/source/cover', { signal: controller.signal }),
        sources
      );
      return { controller, response };
    });
    await vi.waitFor(() => expect(client.cover).toHaveBeenCalledTimes(6));

    asked[6].controller.abort();
    answers.forEach((resolve) => resolve(new Response('cover')));
    await vi.waitFor(() => expect(client.cover).toHaveBeenCalledTimes(7));
    answers.forEach((resolve) => resolve(new Response('cover')));

    expect((await asked[6].response).status).toBe(502);
    expect((await asked[7].response).status).toBe(200);
    expect(client.cover.mock.calls.map(([id]) => id)).not.toContain('al-6');
  });
});

describe('serveSourceAlbum', () => {
  beforeEach(() => {
    client.tracksOf.mockReset().mockResolvedValue([{ title: 'One' }]);
    playerOf.mockReset().mockResolvedValue(client);
  });

  it('answers the tracks of the album from its server', async () => {
    const response = await serveSourceAlbum(path, sources);

    expect(await response.json()).toEqual([{ title: 'One' }]);
    expect(client.tracksOf).toHaveBeenCalledWith('song:1');
  });

  it('is not found for a path of no server', async () => {
    expect((await serveSourceAlbum('/music', sources)).status).toBe(404);
    expect((await serveSourceAlbum(null, sources)).status).toBe(404);
    playerOf.mockResolvedValue(undefined);
    expect((await serveSourceAlbum(path, sources)).status).toBe(404);
  });

  it('is a bad gateway when the server, or its saved password, fails', async () => {
    client.tracksOf.mockRejectedValue(new Error('offline'));
    expect((await serveSourceAlbum(path, sources)).status).toBe(502);

    playerOf.mockRejectedValue(new Error('unreadable'));
    expect((await serveSourceAlbum(path, sources)).status).toBe(502);
  });
});

describe('serveSource for the Internet Archive', () => {
  const services = createServices('Tunelle/1.0');
  const archive = { playerOf: async (id: string) => services.players.get(id) };
  const redirectTo = (location: string) =>
    vi.mocked(httpsRequest).mockImplementationOnce((_url, _options, callback) => {
      const response = { statusCode: 302, headers: { location }, destroy: vi.fn() } as unknown as IncomingMessage;
      queueMicrotask(() => (callback as (response: IncomingMessage) => void)(response));
      return { on: vi.fn(), end: vi.fn(), setTimeout: vi.fn() } as never;
    });

  beforeEach(() => vi.mocked(httpsRequest).mockReset());

  it('refuses a host that the Archive did not name, also through a redirect', async () => {
    redirectTo('https://evil.example/a.mp3');

    const response = await serveSource('audio', 'archive:item:a.mp3', ask(), archive);

    expect(response.status).toBe(404);
    expect(vi.mocked(httpsRequest).mock.calls.map(([url]) => String(url))).toEqual(['https://archive.org/download/item/a.mp3']);
  });

  it.each(['archive:item:../../a', 'archive:https://evil.example', `archive:${serverId}/..`, 'other:item:a.mp3'])(
    'asks nothing for the path %s',
    async (path) => {
      expect((await serveSource('audio', path, ask(), archive)).status).toBe(404);
      expect(httpsRequest).not.toHaveBeenCalled();
    }
  );
});

describe('serveSourceCredit', () => {
  const creditOf = vi.fn();
  const credits = { archive: { ...createServices('Tunelle/1.0').archive, creditOf } };

  beforeEach(() => void creditOf.mockReset().mockResolvedValue({ collection: { identifier: 'SineWaves', name: 'The Sine Waves' } }));

  it('answers the credit of an item of the Archive', async () => {
    const response = await serveSourceCredit('archive:show', credits);

    expect(await response.json()).toEqual({ collection: { identifier: 'SineWaves', name: 'The Sine Waves' } });
    expect(creditOf).toHaveBeenCalledWith('show');
  });

  it.each([null, '/music', path])('is not found for %s', async (asked) => {
    expect((await serveSourceCredit(asked, credits)).status).toBe(404);
    expect(creditOf).not.toHaveBeenCalled();
  });

  it('is a bad gateway when the Archive fails', async () => {
    creditOf.mockRejectedValue(new Error('offline'));

    expect((await serveSourceCredit('archive:show', credits)).status).toBe(502);
  });
});
