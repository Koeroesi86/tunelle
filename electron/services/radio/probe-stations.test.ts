import { Readable } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { openUpstream } from '../../protocols/radio-proxy';
import { createStationProbe, type ProbeResult } from './probe-stations';

vi.mock('../../protocols/radio-proxy', () => ({ openUpstream: vi.fn() }));

const response = (contentType: string, chunks: string[] = ['audio']) =>
  Object.assign(Readable.from(chunks.map((chunk) => Buffer.from(chunk))), { headers: { 'content-type': contentType } });

const streams: Record<string, () => ReturnType<typeof response>> = {
  'http://audio': () => response('audio/mpeg'),
  'http://page': () => response('text/html; charset=utf-8'),
  'http://silent': () => response('audio/mpeg', []),
};

const open = async (address: string) => {
  const stream = streams[address];
  if (!stream) throw new Error('refused');

  return stream() as unknown as Awaited<ReturnType<typeof openUpstream>>;
};

const run = async (stations: [string, string][], probe = createStationProbe(), cancel = new AbortController().signal) => {
  const reports: ProbeResult[] = [];
  await probe(stations, cancel, (result) => reports.push(result));

  return reports;
};

describe('the probing of stations', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.mocked(openUpstream).mockReset().mockImplementation(open);
  });

  afterEach(() => vi.useRealTimers());

  it('takes a station that sends audio as reachable, and not one that refuses, sends a page or sends nothing', async () => {
    const reports = await run([
      ['a', 'http://audio'],
      ['b', 'http://gone'],
      ['c', 'http://page'],
      ['d', 'http://silent'],
    ]);

    expect(reports).toEqual([{ reachable: ['a'], unreachable: ['b', 'c', 'd'] }]);
  });

  it('reports after every batch of six', async () => {
    const reports = await run(Array.from({ length: 8 }, (_, index): [string, string] => [`${index}`, 'http://audio']));

    expect(reports.map(({ reachable }) => reachable.length)).toEqual([6, 2]);
  });

  it('believes an answer for ten minutes, and asks again after that', async () => {
    const probe = createStationProbe();

    await run([['a', 'http://audio']], probe);
    await run([['a', 'http://audio']], probe);
    expect(openUpstream).toHaveBeenCalledTimes(1);

    vi.setSystemTime(Date.now() + 10 * 60_000);
    await run([['a', 'http://audio']], probe);
    expect(openUpstream).toHaveBeenCalledTimes(2);
  });

  it('reports nothing and remembers nothing of a probe that was cancelled', async () => {
    const probe = createStationProbe();
    const cancel = new AbortController();
    vi.mocked(openUpstream).mockImplementationOnce(async () => {
      cancel.abort();
      throw new Error('aborted');
    });

    expect(await run([['a', 'http://audio']], probe, cancel.signal)).toEqual([]);
    expect(await run([['a', 'http://audio']], probe)).toEqual([{ reachable: ['a'], unreachable: [] }]);
  });
});
