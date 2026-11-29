import path from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { memoryFs } from '../../test-memory-fs';
import { cacheFolder } from '../../protocols/cache-folder';
import { logError } from '../../utils/log-error';
import { createCoverCache, pruneCovers } from './archive-covers';

vi.mock('fs/promises', () => ({ ...memoryFs.promises }));
vi.mock('electron', () => ({ app: { getPath: () => '/home/me' } }));
vi.mock('../../utils/log-error', () => ({ logError: vi.fn() }));

const day = 24 * 60 * 60_000;
const urlOf = (name: string) => new URL(`https://archive.org/services/img/${name}`);
const signal = () => new AbortController().signal;
const picture = (body: string | Uint8Array<ArrayBuffer> = 'picture') => new Response(body, { headers: { 'content-type': 'image/png' } });
const asking = () => vi.fn(async (_url: URL, _signal: AbortSignal) => picture());
const files = () => memoryFs.sync.readdirSync(cacheFolder('archive-covers'));

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
  vi.setSystemTime(100 * day);
  vi.mocked(logError).mockClear();
  memoryFs.reset();
});
afterEach(() => void vi.useRealTimers());

describe('the cache of the covers', () => {
  it('asks once for a cover, and serves it with its type from the folder, also in a later run', async () => {
    const ask = asking();
    await createCoverCache(ask)(urlOf('a'), signal());
    vi.setSystemTime(130 * day - 1);

    const response = await createCoverCache(ask)(urlOf('a'), signal());

    expect(await response.text()).toBe('picture');
    expect(response.headers.get('content-type')).toBe('image/png');
    expect(response.headers.get('content-length')).toBe('7');
    expect(ask).toHaveBeenCalledTimes(1);
  });

  it('asks again for a cover after 30 days, also for one that was used meanwhile', async () => {
    const ask = asking();
    const cover = createCoverCache(ask);
    await cover(urlOf('a'), signal());
    vi.setSystemTime(129 * day);
    await cover(urlOf('a'), signal());
    vi.setSystemTime(130 * day);

    await cover(urlOf('a'), signal());

    expect(ask).toHaveBeenCalledTimes(2);
  });

  it('shares one request between those who want a cover at the same time', async () => {
    const ask = asking();
    const cover = createCoverCache(ask);

    const both = await Promise.all([cover(urlOf('a'), signal()), cover(urlOf('a'), signal())]);

    expect(await Promise.all(both.map((response) => response.text()))).toEqual(['picture', 'picture']);
    expect(ask).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['an answer that is an error', async () => new Response('none', { status: 404 })],
    ['a request that fails', () => Promise.reject(new Error('offline'))],
  ])('does not keep %s', async (_what, failing) => {
    const ask = asking().mockImplementationOnce(failing);
    const cover = createCoverCache(ask);
    await cover(urlOf('a'), signal()).catch(() => undefined);

    expect((await cover(urlOf('a'), signal())).status).toBe(200);
    expect(ask).toHaveBeenCalledTimes(2);
  });

  it('removes the covers that expired and, past 100 MB, those used the longest ago, when a cover is written', async () => {
    const large = vi.fn(async () => picture(new Uint8Array(40 * 1024 ** 2)));
    const cover = createCoverCache(large);
    await cover(urlOf('old'), signal());
    await pruneCovers();
    const [old] = files();
    vi.setSystemTime(131 * day);
    await cover(urlOf('first'), signal());
    await pruneCovers();
    const [first] = files();
    expect(first).not.toBe(old);
    vi.setSystemTime(132 * day);
    await cover(urlOf('second'), signal());
    vi.setSystemTime(133 * day);
    await cover(urlOf('first'), signal());
    vi.setSystemTime(134 * day);

    await cover(urlOf('third'), signal());
    await pruneCovers();

    expect(files()).toHaveLength(2);
    expect(files()).toContain(first);
    await cover(urlOf('second'), signal());
    expect(large).toHaveBeenCalledTimes(5);
  });

  it('serves a cover that it can not keep', async () => {
    memoryFs.sync.mkdirSync(path.dirname(cacheFolder('archive-covers')));
    memoryFs.sync.writeFileSync(cacheFolder('archive-covers'), 'a file where the folder should be');

    const response = await createCoverCache(asking())(urlOf('a'), signal());

    expect(await response.text()).toBe('picture');
    expect(logError).toHaveBeenCalled();
  });

  it('goes on while one of those who want a cover still waits, and ends when all are gone', async () => {
    let asked: AbortSignal | undefined;
    const cover = createCoverCache(
      (_url, ending) =>
        new Promise<Response>((_resolve, reject) => {
          asked = ending;
          ending.addEventListener('abort', () => reject(new Error('ended')));
        })
    );
    const [first, second] = [new AbortController(), new AbortController()];
    const waiting = Promise.allSettled([cover(urlOf('a'), first.signal), cover(urlOf('a'), second.signal)]);
    await vi.waitFor(() => expect(asked).toBeDefined());

    first.abort();
    expect(asked?.aborted).toBe(false);
    second.abort();

    expect(asked?.aborted).toBe(true);
    expect((await waiting).map(({ status }) => status)).toEqual(['rejected', 'rejected']);
  });

  it('ends a cover that is not there after 30 seconds', async () => {
    const cover = createCoverCache(
      (_url, ending) => new Promise<Response>((_resolve, reject) => ending.addEventListener('abort', () => reject(new Error('ended'))))
    );
    const waiting = expect(cover(urlOf('a'), signal())).rejects.toThrow('ended');
    await vi.advanceTimersByTimeAsync(30_000);

    await waiting;
  });

  it('asks nothing for a request that is already gone', async () => {
    const ask = asking();
    const gone = new AbortController();
    gone.abort();

    await expect(createCoverCache(ask)(urlOf('a'), gone.signal)).rejects.toThrow();
    expect(ask).not.toHaveBeenCalled();
  });
});
