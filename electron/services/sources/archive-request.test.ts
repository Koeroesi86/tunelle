import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import type { IncomingMessage } from 'node:http';
import { archiveUrl, openArchive } from './archive-request';
import { openSource } from './source-request';

vi.mock('./source-request', () => ({ openSource: vi.fn() }));

const open = (url: URL, signal = new AbortController().signal) => openArchive(url, {}, signal);
const started = () => vi.mocked(openSource).mock.calls.map(([url]) => url.href);

describe('the pace of the requests to the Archive', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout'] });
    vi.setSystemTime(0);
    vi.mocked(openSource)
      .mockReset()
      .mockResolvedValue({ statusCode: 200, headers: {} } as IncomingMessage);
  });
  afterEach(() => void vi.useRealTimers());

  it('starts two a second for a host, and does not hold another host back', async () => {
    const calls = ['/a', '/b', '/c', 'https://ia1.us.archive.org/d'].map((path) => open(archiveUrl(path)));

    await vi.advanceTimersByTimeAsync(1);
    expect(started()).toEqual(['https://archive.org/a', 'https://ia1.us.archive.org/d']);
    await vi.advanceTimersByTimeAsync(499);
    expect(started()).toHaveLength(3);
    await vi.advanceTimersByTimeAsync(500);
    expect(started()).toHaveLength(4);
    await Promise.all(calls);
  });

  it('gives no turn to a request that is gone while it waits', async () => {
    // past the turns of the test before
    vi.setSystemTime(60_000);
    const abort = new AbortController();
    const first = open(archiveUrl('/first'));
    const gone = expect(open(archiveUrl('/gone'), abort.signal)).rejects.toThrow();
    const last = open(archiveUrl('/last'));

    abort.abort();
    await vi.advanceTimersByTimeAsync(500);

    await Promise.all([first, gone, last]);
    expect(started()).toEqual(['https://archive.org/first', 'https://archive.org/last']);
  });
});

describe('the address that TUNELLE_ARCHIVE_URL names', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.stubEnv('TUNELLE_ARCHIVE_URL', 'http://127.0.0.1:4567');
    vi.mocked(openSource)
      .mockReset()
      .mockResolvedValue({ statusCode: 200, headers: {} } as IncomingMessage);
  });
  afterEach(() => void vi.unstubAllEnvs());

  it('is the whole Archive, and the real one is not asked', async () => {
    const named = await import('./archive-request');
    const ask = (url: URL) => named.openArchive(url, {}, new AbortController().signal);

    expect(await ask(named.archiveUrl('/metadata/item'))).toBeDefined();
    expect(await ask(new URL('https://archive.org/metadata/item'))).toBeUndefined();
    expect(await ask(new URL('http://127.0.0.1:1/metadata/item'))).toBeUndefined();
    expect(started()).toEqual(['http://127.0.0.1:4567/metadata/item']);
  });
});
