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
