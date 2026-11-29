import { EventEmitter } from 'node:events';
import { PassThrough, Readable } from 'node:stream';
import type { IncomingMessage } from 'node:http';
import { request } from 'node:https';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ArchiveSearch } from '@shared/schemas/sources';
import { memoryFs } from '../../test-memory-fs';
import { hasDecoder } from '../../protocols/ffmpeg-decoders';
import { createArchiveClient } from './archive-client';

vi.mock('node:https', () => ({ request: vi.fn() }));
vi.mock('fs/promises', () => ({ ...memoryFs.promises }));
vi.mock('electron', () => ({ app: { getPath: () => '/home/me' } }));
vi.mock('../../protocols/ffmpeg-decoders', () => ({ hasDecoder: vi.fn() }));

const respond = (body: Readable, statusCode: number, headers: IncomingMessage['headers']) =>
  Object.assign(body, { statusCode, headers }) as unknown as IncomingMessage;
const answer = (body: string | Buffer, statusCode = 200, headers: IncomingMessage['headers'] = {}) =>
  respond(Readable.from([Buffer.from(body)]), statusCode, headers);
const json = (body: object) => answer(JSON.stringify(body), 200, { 'content-type': 'application/json' });
const redirect = (location: string) => answer('', 302, { location });

const outgoing = () => Object.assign(new EventEmitter(), { end: vi.fn(), destroy: vi.fn(), setTimeout: vi.fn() });

/** Makes the next request answer with this response; an abort of the request ends the body, as it does in Node */
const reply = (response: IncomingMessage) =>
  vi.mocked(request).mockImplementationOnce((_url, options, callback) => {
    const { signal } = options as { signal?: AbortSignal };
    signal?.addEventListener('abort', () => response.destroy(new Error('aborted')));
    queueMicrotask(() => (callback as (response: IncomingMessage) => void)(response));
    return outgoing() as never;
  });

const asked = () => vi.mocked(request).mock.calls.map(([url]) => String(url));
const askedUrl = (call = 0) => new URL(asked()[call]);
const askedHeaders = (call = 0) => (vi.mocked(request).mock.calls[call][1] as { headers: Record<string, string> }).headers;

/** The result of a call after the waits between the requests have passed */
const paced = async <T>(call: Promise<T>) => {
  const settled = call.then(
    (value) => () => value,
    (error: unknown) => () => {
      throw error;
    }
  );
  await vi.advanceTimersByTimeAsync(5000);
  return (await settled)();
};

const client = () => createArchiveClient('Tunelle/1.0');
const signal = () => new AbortController().signal;
const search = (choice: Partial<ArchiveSearch> = {}) => client().search({ collection: 'live', query: '', start: 0, size: 20, ...choice });
const found = (numFound: number, docs: object[] = []) => json({ response: { numFound, docs } });
const item = (files: object[], metadata: object = { title: 'Barton Hall', creator: 'Grateful Dead', date: '1977-05-08' }) => json({ metadata, files });
const tracksOf = (files: object[]) => {
  reply(item(files));
  return paced(client().tracksOf('gd77'));
};

let test = 0;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
  // days of its own, so the turns that an earlier test took are long over, also one that moved the clock
  vi.setSystemTime(++test * 10 * 86_400_000);
  vi.mocked(request).mockReset();
  vi.mocked(hasDecoder).mockReset().mockResolvedValue(true);
  memoryFs.reset();
});
afterEach(() => void vi.useRealTimers());

describe('the search of the Internet Archive', () => {
  it('asks for the most downloaded items of the choice when nothing is typed', async () => {
    reply(found(1, [{ identifier: 'gd77', title: 'Barton Hall', creator: ['Grateful Dead', 'Guest'], date: '1977-05-08T00:00:00Z' }]));

    const page = await paced(search({ query: '  ', start: 40 }));

    const { origin, pathname, searchParams } = askedUrl();
    expect(origin + pathname).toBe('https://archive.org/advancedsearch.php');
    expect(searchParams.get('q')).toBe('collection:etree AND mediatype:etree');
    expect(searchParams.getAll('fl[]')).toEqual(['identifier', 'title', 'creator', 'date', 'format', 'collection']);
    expect(searchParams.get('sort[]')).toBe('downloads desc');
    expect(Object.fromEntries(searchParams)).toMatchObject({ rows: '20', page: '3', output: 'json' });
    expect(askedHeaders()).toEqual({ 'User-Agent': 'Tunelle/1.0' });
    expect(page).toEqual({
      total: 1,
      items: [{ id: 'gd77', title: 'Barton Hall', artist: 'Grateful Dead, Guest', year: '1977', coverArt: 'gd77' }],
    });
  });

  it('keeps what is typed from widening the choice', async () => {
    reply(found(0));

    await paced(search({ collection: 'publicDomain', query: 'Don’t*) OR (collection:movies -piano "Café' }));

    expect(askedUrl().searchParams.get('q')).toBe('(don’t or collection movies piano café) AND mediatype:audio AND licenseurl:*publicdomain*');
    expect(askedUrl().searchParams.has('sort[]')).toBe(false);
  });

  it.each([
    ['week', 'week desc'],
    ['added', 'publicdate desc'],
    ['newest', 'date desc'],
    ['oldest', 'date asc'],
  ] as const)('sorts by %s as %s, with and without a search', async (sort, order) => {
    reply(found(0));
    reply(found(0));

    await paced(search({ sort }));
    await paced(search({ sort, query: 'dead' }));

    expect([0, 1].map((call) => askedUrl(call).searchParams.getAll('sort[]'))).toEqual([[order], [order]]);
  });

  it('adds the filters to the words and the choice', async () => {
    reply(found(0));

    await paced(search({ query: 'dead', lossless: true, decade: 1990 }));

    expect(askedUrl().searchParams.get('q')).toBe(
      '(dead) AND collection:etree AND mediatype:etree AND format:("Flac" OR "24bit Flac" OR "Shorten") AND NOT collection:stream_only AND year:[1990 TO 1999]'
    );
    expect(hasDecoder).toHaveBeenCalledWith('shorten');
  });

  it('does not ask for Shorten as lossless where ffmpeg has no decoder for it', async () => {
    vi.mocked(hasDecoder).mockResolvedValue(false);
    reply(found(0));

    await paced(search({ lossless: true }));

    expect(askedUrl().searchParams.get('q')).toBe('collection:etree AND mediatype:etree AND format:("Flac" OR "24bit Flac") AND NOT collection:stream_only');
  });

  it('adds nothing for a filter that is off', async () => {
    reply(found(0));

    await paced(search({ collection: 'publicDomain', lossless: false }));

    expect(askedUrl().searchParams.get('q')).toBe('mediatype:audio AND licenseurl:*publicdomain*');
  });

  it('names an item without a title or a date by its identifier', async () => {
    reply(found(1, [{ identifier: 'untitled' }]));

    const { items } = await paced(search());

    expect(items).toEqual([{ id: 'untitled', title: 'untitled', artist: '', year: '', coverArt: 'untitled' }]);
  });

  const shared = ['etree', 'stream_only', 'fav-someone'];

  it.each([
    ['its own picture for a show with an uploaded JPEG', ['PNG', 'JPEG'], ['GratefulDead', 'etree'], 'gd77'],
    ['its own picture for an item with one format, an uploaded GIF', 'Animated GIF', ['GratefulDead', 'etree'], 'gd77'],
    ['its own picture for an item with an item image', ['PNG', 'Item Image'], ['GratefulDead', 'etree'], 'gd77'],
    ['the picture of the band for a show with drawn pictures alone', ['PNG', 'JPEG Thumb', 'Item Tile'], [...shared, 'GratefulDead'], 'GratefulDead'],
    ['the picture of the band for a show without any format', undefined, ['GratefulDead', 'etree'], 'GratefulDead'],
    ['its own picture for a show of no band', ['PNG'], shared, 'gd77'],
    ['its own picture for a show whose band has no usable name', ['PNG'], ['etree', 'not a name'], 'gd77'],
    ['its own picture for an item that is not a show', ['PNG'], ['opensource_audio'], 'gd77'],
  ])('gives %s', async (_, format, collection, coverArt) => {
    reply(found(1, [{ identifier: 'gd77', format, collection }]));

    const { items } = await paced(search());

    expect(items).toEqual([expect.objectContaining({ id: 'gd77', coverArt })]);
  });

  it.each([
    ['the 24-bit FLAC first', ['VBR MP3', 'Flac', '24bit Flac'], [], { codec: 'FLAC', lossless: 1, bitDepth: 24 }],
    ['FLAC', ['Shorten', 'Flac', 'VBR MP3'], [], { codec: 'FLAC', lossless: 1 }],
    ['Shorten', ['Shorten', 'VBR MP3'], [], { codec: 'SHORTEN', lossless: 1 }],
    ['the one format of an item', 'Ogg Vorbis', [], { codec: 'VORBIS', lossless: 0 }],
    ['the lossy format of a stream-only show', ['24bit Flac', 'Flac', 'Shorten', 'VBR MP3'], ['etree', 'stream_only'], { codec: 'MP3', lossless: 0 }],
    ['none for a stream-only show that lists lossless files alone', ['Flac'], ['stream_only'], {}],
    ['none for an item without audio', ['PNG', 'Text'], [], {}],
  ])('tells as the format of an item %s', async (_, format, collection, expected) => {
    reply(found(1, [{ identifier: 'gd77', format, collection }]));

    const { items } = await paced(search());

    expect(items).toEqual([{ id: 'gd77', title: 'gd77', artist: '', year: '', coverArt: expect.any(String), ...expected }]);
  });

  it('badges what an item plays as where ffmpeg has no Shorten decoder', async () => {
    vi.mocked(hasDecoder).mockResolvedValue(false);
    reply(
      found(2, [
        { identifier: 'derived', format: ['Shorten', 'VBR MP3'] },
        { identifier: 'original', format: ['Shorten'] },
      ])
    );

    const { items } = await paced(search());

    expect(items).toEqual([expect.objectContaining({ codec: 'MP3' }), expect.not.objectContaining({ codec: expect.anything() })]);
    expect(hasDecoder).toHaveBeenCalledWith('shorten');
  });

  it('does not ask ffmpeg about Shorten when no item of a page offers it', async () => {
    reply(
      found(2, [
        { identifier: 'flac', format: ['Flac'] },
        { identifier: 'streamed', format: ['Shorten', 'VBR MP3'], collection: ['stream_only'] },
      ])
    );

    await paced(search());

    expect(hasDecoder).not.toHaveBeenCalled();
  });

  it('counts no more than the pages that the Archive answers, and asks for none past them', async () => {
    reply(found(45_000));

    expect(await paced(search({ size: 30 }))).toMatchObject({ total: 9990 });
    expect(await paced(search({ start: 9990, size: 30 }))).toEqual({ items: [] });
    expect(request).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['not JSON', answer('<html>'), /JSON/],
    ['another shape', json({ error: 'RANGE_OUT_OF_BOUNDS' }), /response/],
    ['a status outside 200-299', answer('Broken', 500), /archive\.org answered 500/],
    ['a redirect to another host', redirect('https://evil.example/search'), /somewhere else/],
  ])('fails for an answer that is %s', async (_what, response, message) => {
    reply(response);

    await expect(paced(search())).rejects.toThrow(message);
  });

  it('fails when the Archive does not answer in time', async () => {
    const sent = outgoing();
    sent.destroy.mockImplementation((error: Error) => sent.emit('error', error));
    vi.mocked(request).mockImplementationOnce(() => {
      queueMicrotask(() => sent.emit('timeout'));
      return sent as never;
    });

    await expect(paced(search())).rejects.toThrow('archive.org did not answer');
  });

  it('fails when the answer starts and does not end', async () => {
    reply(respond(new PassThrough(), 200, {}));
    const failure = expect(search()).rejects.toThrow('aborted');

    await vi.advanceTimersByTimeAsync(30_000);

    await failure;
  });

  it('asks again after the wait that a 429 names', async () => {
    reply(answer('', 429, { 'retry-after': '3' }));
    reply(found(0));
    const page = search();

    await vi.advanceTimersByTimeAsync(2999);
    expect(request).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);

    expect(await page).toEqual({ total: 0, items: [] });
    expect(request).toHaveBeenCalledTimes(2);
  });
});

describe('the tracks of an item', () => {
  it('are the files of the format, with what the item and the file tell', async () => {
    const tracks = await tracksOf([{ name: 'disc 1/01:intro.flac', format: 'Flac', title: 'Intro', track: '1/17', length: '96.98' }]);

    expect(asked()).toEqual(['https://archive.org/metadata/gd77']);
    expect(tracks).toEqual([
      {
        path: 'archive:gd77:disc 1/01:intro.flac',
        title: 'Intro',
        artist: 'Grateful Dead',
        album: 'Barton Hall',
        year: '1977',
        track: '1',
        disk: '',
        genre: '',
        picture: null,
        duration: 96.98,
        codec: 'FLAC',
        bitrate: null,
        lossless: 1,
      },
    ]);
  });

  it('fall back to the name of the file, the creator of the file and the identifier', async () => {
    reply(item([{ name: 'set/t01.flac', format: 'Flac', creator: 'Guest' }], {}));

    expect(await paced(client().tracksOf('gd77'))).toMatchObject([{ title: 't01', artist: 'Guest', album: 'gd77', year: '', track: '', duration: null }]);
  });

  it.each([
    ['01:37', 97],
    ['1:02:03', 3723],
    ['unknown', null],
  ])('read the length %s', async (length, duration) => {
    expect(await tracksOf([{ name: 'a.flac', format: 'Flac', length }])).toMatchObject([{ duration }]);
  });

  it.each([
    [['VBR MP3', 'Ogg Vorbis', 'Flac'], 'Flac', 'FLAC', 1],
    [['Flac', '24bit Flac'], '24bit Flac', 'FLAC', 1],
    [['64Kbps MP3', 'Ogg Vorbis', 'VBR MP3'], 'VBR MP3', 'MP3', 0],
    [['64Kbps MP3', '128Kbps MP3'], '128Kbps MP3', 'MP3', 0],
    [['Shorten', 'Flac'], 'Flac', 'FLAC', 1],
    [['Shorten', '24bit Flac'], '24bit Flac', 'FLAC', 1],
    [['VBR MP3', 'Ogg Vorbis', 'Shorten'], 'Shorten', 'SHORTEN', 1],
    [['Shorten'], 'Shorten', 'SHORTEN', 1],
  ])('are of one format of %j: %s', async (formats, chosen, codec, lossless) => {
    const tracks = await tracksOf(formats.map((format) => ({ name: `${format}.audio`, format })));

    expect(tracks).toMatchObject([{ title: chosen, codec, lossless }]);
    expect(tracks).toHaveLength(1);
  });

  it.each([
    ['the derived MP3', ['Shorten', 'VBR MP3'], [{ path: 'archive:gd77:VBR MP3.audio', codec: 'MP3', lossless: 0 }]],
    ['the derived Ogg', ['Shorten', 'Ogg Vorbis'], [{ path: 'archive:gd77:Ogg Vorbis.audio', codec: 'VORBIS', lossless: 0 }]],
    ['none for Shorten alone', ['Shorten'], []],
  ])('are, where ffmpeg has no Shorten decoder, %s', async (_what, formats, expected) => {
    vi.mocked(hasDecoder).mockResolvedValue(false);

    const tracks = await tracksOf(formats.map((format) => ({ name: `${format}.audio`, format })));

    expect(tracks).toMatchObject(expected);
    expect(tracks).toHaveLength(expected.length);
    expect(hasDecoder).toHaveBeenCalledWith('shorten');
  });

  it.each([
    ['without Shorten files', [{ name: 'a.flac', format: 'Flac' }]],
    [
      'whose Shorten files are not handed out',
      [
        { name: 'a.shn', format: 'Shorten', private: 'true' },
        { name: 'a.mp3', format: 'VBR MP3' },
      ],
    ],
  ])('do not ask ffmpeg about Shorten for an item %s', async (_what, files) => {
    await expect(tracksOf(files)).resolves.toHaveLength(1);
    expect(hasDecoder).not.toHaveBeenCalled();
  });

  it('are not the files that the Archive does not hand out', async () => {
    const tracks = await tracksOf([
      { name: 'a.flac', format: 'Flac', private: 'true' },
      { name: 'b.flac', format: 'Flac', private: true },
      { name: 'a.mp3', format: 'VBR MP3' },
    ]);

    expect(tracks).toMatchObject([{ path: 'archive:gd77:a.mp3', lossless: 0 }]);
  });

  it('leave out a file whose name makes no path', async () => {
    const tracks = await tracksOf([
      { name: '../secret.flac', format: 'Flac' },
      { name: 'a.flac', format: 'Flac' },
    ]);

    expect(tracks).toMatchObject([{ path: 'archive:gd77:a.flac' }]);
  });

  it('are none for an item with nothing that plays', async () => {
    expect(await tracksOf([{ name: 'a.wav', format: 'WAVE' }, { name: 'info.txt' }])).toEqual([]);
  });

  it('follow their numbers when each has its own', async () => {
    const tracks = await tracksOf([
      { name: 'ending.flac', format: 'Flac', track: '2' },
      { name: 'opening.flac', format: 'Flac', track: '1' },
    ]);

    expect(tracks.map(({ title }) => title)).toEqual(['opening', 'ending']);
  });

  it('follow their names when the numbers start again on each disc', async () => {
    const names = ['d2t01.flac', 'd1t10.flac', 'd1t2.flac'];

    const tracks = await tracksOf(names.map((name, index) => ({ name, format: 'Flac', track: String(index % 2) })));

    expect(tracks.map(({ title }) => title)).toEqual(['d1t2', 'd1t10', 'd2t01']);
  });

  it('are not there for an item that is gone', async () => {
    reply(json({}));

    await expect(paced(client().tracksOf('gone'))).rejects.toThrow('The Archive has no item gone');
  });

  it('are remembered as gone once the Archive said so', async () => {
    const archive = client();
    reply(json({}));

    expect(archive.wasFoundGone('gone')).toBe(false);
    await expect(paced(archive.tracksOf('gone'))).rejects.toThrow();
    expect(archive.wasFoundGone('gone')).toBe(true);
    await expect(archive.isGone('gone')).resolves.toBe(true);
    expect(request).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['gone', {}, true],
    ['there', { metadata: {}, files: [] }, false],
  ])('are asked about once, for an item that is %s', async (_state, body, gone) => {
    const archive = client();
    reply(json(body));

    await expect(paced(archive.isGone('gd77'))).resolves.toBe(gone);
    await expect(archive.isGone('gd77')).resolves.toBe(gone);
    expect(askedUrl().pathname).toBe('/metadata/gd77');
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('are not taken for gone when the Archive can not be asked, and asked about again', async () => {
    const archive = client();
    reply(answer('', 500));
    reply(json({}));

    await expect(paced(archive.isGone('gd77'))).rejects.toThrow();
    expect(archive.wasFoundGone('gd77')).toBe(false);
    await expect(paced(archive.isGone('gd77'))).resolves.toBe(true);
  });

  it('are not asked for with an id that is none', async () => {
    await expect(client().tracksOf('../etc')).rejects.toThrow();
    expect(request).not.toHaveBeenCalled();
  });
});

describe('the credit of an item', () => {
  const live = (collection: string[] | string) => item([], { collection });
  const band = (result: object) => json({ result });

  it('is the collection of the band of a live show, with its name and rights notice', async () => {
    reply(live(['fav-someone', 'stream_only', 'GratefulDead', 'etree']));
    reply(band({ title: 'Grateful Dead', rights: 'No commercial gain.' }));

    const credit = await paced(client().creditOf('gd77:a.flac'));

    expect(asked()).toEqual(['https://archive.org/metadata/gd77', 'https://archive.org/metadata/GratefulDead/metadata']);
    expect(credit).toEqual({ collection: { identifier: 'GratefulDead', name: 'Grateful Dead', notice: 'No commercial gain.' } });
  });

  it('names a collection with no title after its identifier', async () => {
    reply(live(['SineWaves', 'etree']));
    reply(json({}));

    expect(await paced(client().creditOf('show'))).toEqual({ collection: { identifier: 'SineWaves', name: 'SineWaves', notice: undefined } });
  });

  it.each([
    ['an item of no live collection', { metadata: { collection: 'netlabels' }, files: [] }],
    ['a show in the shared collections only', { metadata: { collection: ['etree', 'stream_only'] }, files: [] }],
    ['a collection whose name makes no path', { metadata: { collection: ['..', 'etree'] }, files: [] }],
    ['an item that is gone', {}],
  ])('has no collection for %s', async (_what, body) => {
    reply(json(body));

    expect(await paced(client().creditOf('gd77'))).toEqual({});
    expect(request).toHaveBeenCalledTimes(1);
  });
});

describe('the answers that are kept', () => {
  const hour = 60 * 60_000;
  const show = () => item([{ name: 'a.flac', format: 'Flac' }], { collection: ['GratefulDead', 'etree'] });
  const band = () => json({ result: { title: 'Grateful Dead' } });
  const later = (milliseconds: number) => vi.setSystemTime(Date.now() + milliseconds);

  it('give the tracks, the gone check and the credit of an item from one request, also when they ask at the same time', async () => {
    const archive = client();
    reply(show());
    reply(band());

    const [tracks, credit, gone] = await paced(Promise.all([archive.tracksOf('gd77'), archive.creditOf('gd77:a.flac'), archive.isGone('gd77')]));

    expect([tracks.length, credit.collection?.name, gone]).toEqual([1, 'Grateful Dead', false]);
    expect(asked()).toEqual(['https://archive.org/metadata/gd77', 'https://archive.org/metadata/GratefulDead/metadata']);
  });

  it('keep an item for an hour, and then ask again', async () => {
    const archive = client();
    reply(show());
    await paced(archive.tracksOf('gd77'));
    later(hour - 10_000);
    await archive.tracksOf('gd77');
    expect(request).toHaveBeenCalledTimes(1);

    later(10_000);
    reply(show());
    await paced(archive.tracksOf('gd77'));

    expect(request).toHaveBeenCalledTimes(2);
  });

  it('keep the collection of a band for a day', async () => {
    const archive = client();
    reply(show());
    reply(band());
    await paced(archive.creditOf('gd77'));
    later(23 * hour);
    reply(show());
    await paced(archive.creditOf('gd77'));
    expect(request).toHaveBeenCalledTimes(3);

    later(hour);
    reply(show());
    reply(band());
    await paced(archive.creditOf('gd77'));

    expect(request).toHaveBeenCalledTimes(5);
  });

  it('do not keep a collection that could not be asked about', async () => {
    const archive = client();
    reply(show());
    reply(answer('', 500));
    await expect(paced(archive.creditOf('gd77'))).rejects.toThrow();
    reply(band());

    expect((await paced(archive.creditOf('gd77'))).collection?.name).toBe('Grateful Dead');
  });

  it('do not keep an item that could not be asked about', async () => {
    const archive = client();
    reply(answer('', 500));
    await expect(paced(archive.tracksOf('gd77'))).rejects.toThrow();
    reply(show());

    expect(await paced(archive.tracksOf('gd77'))).toHaveLength(1);
  });

  it('take an item for there whose answer is not empty and has nothing that can be read', async () => {
    reply(json({ is_dark: true }));

    await expect(paced(client().isGone('dark'))).resolves.toBe(false);
  });

  it('ask whether an item is gone again after an hour, and remember the last answer until then', async () => {
    const archive = client();
    reply(json({}));
    await paced(archive.isGone('gd77'));
    later(hour);

    expect(archive.wasFoundGone('gd77')).toBe(true);
    reply(show());
    await expect(paced(archive.isGone('gd77'))).resolves.toBe(false);
    expect(archive.wasFoundGone('gd77')).toBe(false);
  });

  /** Asks about as many other items as there are, one after the other */
  const askAbout = async (archive: ReturnType<typeof client>, count: number, prefix: string) => {
    for (const index of Array.from({ length: count }, (_, number) => number)) {
      reply(show());
      await paced(archive.tracksOf(`${prefix}${index}`));
    }
  };

  it('are of a hundred bands at most, without the one that was used the longest ago', async () => {
    const archive = client();
    const showOf = (index: number) => item([], { collection: [`band${index}`, 'etree'] });
    for (const index of Array.from({ length: 101 }, (_, number) => number)) {
      reply(showOf(index));
      reply(band());
      await paced(archive.creditOf(`show${index}`));
    }

    reply(showOf(100));
    await paced(archive.creditOf('again100'));
    expect(request).toHaveBeenCalledTimes(203);
    reply(showOf(0));
    reply(band());
    await paced(archive.creditOf('again0'));
    expect(request).toHaveBeenCalledTimes(205);
  });

  it('say whether an item is gone for a thousand items at most, without the one that was used the longest ago', async () => {
    const archive = client();
    for (const index of Array.from({ length: 1001 }, (_, number) => number)) {
      reply(json({}));
      await paced(archive.isGone(`item${index}`));
    }

    expect(['item0', 'item1', 'item1000'].map(archive.wasFoundGone)).toEqual([false, true, true]);
  });

  it('are of fifty items at most, without the one that was used the longest ago', async () => {
    const archive = client();
    await askAbout(archive, 50, 'item');
    await archive.tracksOf('item0');
    await askAbout(archive, 1, 'new');

    await archive.tracksOf('item0');
    expect(request).toHaveBeenCalledTimes(51);
    reply(show());
    await paced(archive.tracksOf('item1'));
    expect(request).toHaveBeenCalledTimes(52);
  });
});

describe('the audio of a track', () => {
  const stream = (id = 'gd77:disc 1/#1?.flac', range?: string) => paced(client().stream(id, range, signal()));

  it('comes from the download address, through its redirect, with the range of the player', async () => {
    reply(redirect('https://ia800609.us.archive.org/9/items/gd77/a.flac'));
    reply(answer('audio', 206, { 'content-type': 'audio/flac', 'content-range': 'bytes 10-14/20' }));

    const response = await stream(undefined, 'bytes=10-');

    expect(asked()).toEqual(['https://archive.org/download/gd77/disc%201/%231%3F.flac', 'https://ia800609.us.archive.org/9/items/gd77/a.flac']);
    expect(askedHeaders(1)).toEqual({ 'User-Agent': 'Tunelle/1.0', Range: 'bytes=10-' });
    expect(response.status).toBe(206);
    expect(response.headers.get('content-range')).toBe('bytes 10-14/20');
    expect(await response.text()).toBe('audio');
  });

  it('follows a redirect that names no host', async () => {
    reply(redirect('/other/a.flac'));
    reply(answer('audio'));

    await stream();

    expect(asked()[1]).toBe('https://archive.org/other/a.flac');
  });

  it.each([
    'https://evil.example/a.flac',
    'https://archive.org.evil.example/a.flac',
    'https://evilarchive.org/a.flac',
    'http://ia800609.us.archive.org/a.flac',
    'https://ia800609.us.archive.org:8443/a.flac',
    'https://user@archive.org/a.flac',
    'file:///etc/passwd',
  ])('is not found when it is redirected to %s, which is not asked', async (location) => {
    reply(redirect(location));

    expect((await stream()).status).toBe(404);
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('is not found when a later redirect leaves the Archive', async () => {
    reply(redirect('https://ia1.us.archive.org/a.flac'));
    reply(redirect('https://evil.example/a.flac'));

    expect((await stream()).status).toBe(404);
    expect(request).toHaveBeenCalledTimes(2);
  });

  it('is not found after too many redirects', async () => {
    Array.from({ length: 5 }, () => reply(redirect('https://archive.org/again')));

    expect((await stream()).status).toBe(404);
    expect(request).toHaveBeenCalledTimes(5);
  });

  it('is not found for a redirect that names no address', async () => {
    reply(answer('', 302));

    expect((await stream()).status).toBe(404);
  });

  it.each(['gd77', '../etc:passwd', 'gd77:../../metadata/x', 'gd77:a//b'])('is not asked for the id %s', async (id) => {
    expect((await stream(id)).status).toBe(404);
    expect(request).not.toHaveBeenCalled();
  });

  it('is not found when the answer is a page', async () => {
    reply(answer('<html>', 503, { 'content-type': 'text/html', 'retry-after': '0' }));
    reply(answer('<html>', 503, { 'content-type': 'text/html', 'retry-after': '0' }));
    reply(answer('<html>', 503, { 'content-type': 'text/html' }));

    expect((await stream()).status).toBe(404);
  });

  it('ends with an error that the reader gets when it fails midway', async () => {
    const body = new PassThrough();
    reply(respond(body, 200, { 'content-type': 'audio/flac' }));
    const response = await stream();
    const reader = response.body!.getReader();
    body.write('start');
    await reader.read();

    body.destroy(new Error('socket hang up'));

    await expect(reader.read()).rejects.toThrow('socket hang up');
  });
});

describe('the cover of an item', () => {
  it('is the picture of the item, also when asked for with a track', async () => {
    reply(answer('picture', 200, { 'content-type': 'image/jpeg' }));

    const response = await paced(client().cover('gd77:a.flac', signal()));

    expect(asked()).toEqual(['https://archive.org/services/img/gd77']);
    expect(await response.text()).toBe('picture');
  });

  it('fails when it is longer than a picture may be', async () => {
    reply(answer(Buffer.alloc(16 * 1024 ** 2 + 1), 200, { 'content-type': 'image/jpeg' }));

    await expect(paced(client().cover('gd77', signal()))).rejects.toThrow('too long');
  });

  it('is one for all the tracks of an item', async () => {
    const archive = client();
    reply(answer('picture', 200, { 'content-type': 'image/jpeg' }));

    const responses = await paced(Promise.all([archive.cover('gd77:a.flac', signal()), archive.cover('gd77:b.flac', signal())]));
    const third = await archive.cover('gd77:c.flac', signal());

    expect(await Promise.all([...responses, third].map((response) => response.text()))).toEqual(['picture', 'picture', 'picture']);
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('is not asked for with an id that is none', async () => {
    expect((await client().cover('..', signal())).status).toBe(404);
    expect(request).not.toHaveBeenCalled();
  });
});
