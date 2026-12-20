import { PassThrough } from 'stream';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { atLiveEdge } from './live-edge';

const byteRate = 1000;
const frameSize = 4;

const chunk = (id: string, body: Buffer) => {
  const size = Buffer.alloc(4);
  size.writeUInt32LE(body.length);
  return Buffer.concat([Buffer.from(id), size, body, Buffer.alloc(body.length % 2)]);
};

const format = Buffer.alloc(16);
format.writeUInt32LE(byteRate, 8);
format.writeUInt16LE(frameSize, 12);
// an odd chunk before the format, which is padded
const header = Buffer.concat([
  Buffer.from('RIFF\xff\xff\xff\xffWAVE', 'latin1'),
  chunk('LIST', Buffer.alloc(3)),
  chunk('fmt ', format),
  Buffer.from('data\xff\xff\xff\xff', 'latin1'),
]);

/** Samples whose bytes count up, so that what was dropped shows */
const samples = (from: number, length: number) => Buffer.from(Array.from({ length }, (_, index) => (from + index) % 251));

const rest = async (chunks: AsyncGenerator<Buffer>) => {
  const read: Buffer[] = [];
  for await (const piece of chunks) read.push(piece);
  return Buffer.concat(read);
};

describe('atLiveEdge', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('hands on a station that is read as fast as it sends, as it is', async () => {
    const audio = new PassThrough();
    const chunks = atLiveEdge(audio, 'steady');

    audio.write(header.subarray(0, 5));
    audio.write(Buffer.concat([header.subarray(5), samples(0, 10)]));
    await expect(chunks.next()).resolves.toEqual({ done: false, value: header });
    const first = chunks.next();
    await vi.advanceTimersByTimeAsync(5000);
    await expect(first).resolves.toEqual({ done: false, value: samples(0, 10) });
    const next = chunks.next();
    audio.end(samples(10, 5));
    await expect(next).resolves.toEqual({ done: false, value: samples(10, 5) });
    await expect(chunks.next()).resolves.toEqual({ done: true, value: undefined });
  });

  it('drops all but the newest second, in whole frames, once more than 8 seconds wait', async () => {
    const audio = new PassThrough();
    const chunks = atLiveEdge(audio, 'steady');

    audio.write(header);
    audio.write(samples(0, 8 * byteRate));
    audio.end(samples(8 * byteRate, 6));

    const read = await rest(chunks);
    // 8006 bytes wait, 7004 of them are whole frames beyond the newest second
    expect(read.equals(Buffer.concat([header, samples(7004, 1002)]))).toBe(true);
  });

  it('holds the samples of a burst back, and starts at its newest second', async () => {
    const audio = new PassThrough();
    const chunks = atLiveEdge(audio, 'steady');
    const taken = vi.fn();

    audio.write(header);
    await chunks.next();
    chunks.next().then(taken);
    // 6 seconds of audio in each half second is a burst
    audio.write(samples(0, 6 * byteRate));
    await vi.advanceTimersByTimeAsync(500);
    audio.write(samples(6 * byteRate, 6 * byteRate));
    await vi.advanceTimersByTimeAsync(500);
    expect(taken).not.toHaveBeenCalled();

    audio.write(samples(12 * byteRate, 500));
    await vi.advanceTimersByTimeAsync(500);
    expect(taken).toHaveBeenCalledWith({ done: false, value: samples(11500, 1000) });
  });

  it('waits until a station without a burst has a second', async () => {
    const audio = new PassThrough();
    const chunks = atLiveEdge(audio, 'steady');
    const taken = vi.fn();

    audio.write(header);
    await chunks.next();
    chunks.next().then(taken);
    for (let sent = 0; sent < 2; sent += 1) {
      expect(taken).not.toHaveBeenCalled();
      audio.write(samples(sent * 500, 500));
      await vi.advanceTimersByTimeAsync(500);
    }

    expect(taken).toHaveBeenCalledOnce();
  });

  it('stops waiting for a burst to end after 5 seconds', async () => {
    const audio = new PassThrough();
    const chunks = atLiveEdge(audio, 'steady');
    const taken = vi.fn();

    audio.write(header);
    await chunks.next();
    chunks.next().then(taken);
    for (let sent = 0; sent < 10; sent += 1) {
      expect(taken).not.toHaveBeenCalled();
      audio.write(samples(0, 2 * byteRate));
      await vi.advanceTimersByTimeAsync(500);
    }

    expect(taken).toHaveBeenCalledOnce();
  });

  /** Connects a station and plays its first second, and gives the chunks to read on */
  const playFirstSecond = async (station: string) => {
    const audio = new PassThrough();
    const chunks = atLiveEdge(audio, station);
    audio.write(header);
    await chunks.next();
    const first = chunks.next();
    audio.write(samples(0, byteRate));
    await vi.advanceTimersByTimeAsync(500);
    await first;
    return { audio, chunks };
  };

  /** Lets the audio run out, and tells whether what comes next is held until there are 4 seconds */
  const runDry = async ({ audio, chunks }: Awaited<ReturnType<typeof playFirstSecond>>) => {
    // the next second of audio comes half a second after the last one ran out
    await vi.advanceTimersByTimeAsync(1500);
    const taken = vi.fn();
    chunks.next().then(taken);
    audio.write(samples(0, byteRate));
    await vi.advanceTimersByTimeAsync(500);
    expect(taken).not.toHaveBeenCalled();
    audio.write(samples(0, 3 * byteRate));
    await vi.advanceTimersByTimeAsync(1000);
    expect(taken).toHaveBeenCalledOnce();
  };

  /** Whether the next connection of a station plays once it has 1 second */
  const startsWithOneSecond = async (station: string) => {
    const audio = new PassThrough();
    const chunks = atLiveEdge(audio, station);
    audio.write(header);
    await chunks.next();
    const taken = vi.fn();
    chunks.next().then(taken);
    audio.write(samples(0, byteRate));
    await vi.advanceTimersByTimeAsync(1000);
    return taken.mock.calls.length === 1;
  };

  it('holds a station that ran dry until it has 4 seconds, and forgets a single time', async () => {
    await runDry(await playFirstSecond('hiccup'));

    await expect(startsWithOneSecond('hiccup')).resolves.toBe(true);
  });

  it('starts a station with 4 seconds once two of its connections ran dry', async () => {
    await runDry(await playFirstSecond('lumpy'));
    await runDry(await playFirstSecond('lumpy'));

    await expect(startsWithOneSecond('lumpy')).resolves.toBe(false);
  });

  it('does not hold a station that ran dry again', async () => {
    const audio = new PassThrough();
    const chunks = atLiveEdge(audio, 'dry twice');
    audio.write(header);
    await chunks.next();
    const first = chunks.next();
    audio.write(samples(0, byteRate));
    await vi.advanceTimersByTimeAsync(500);
    await first;
    await vi.advanceTimersByTimeAsync(2000);
    const second = chunks.next();
    audio.write(samples(0, 4 * byteRate));
    await vi.advanceTimersByTimeAsync(1000);
    await second;

    await vi.advanceTimersByTimeAsync(10_000);
    const third = chunks.next();
    audio.write(samples(0, 10));

    await expect(third).resolves.toEqual({ done: false, value: samples(0, 10) });
  });

  it('keeps 8 seconds', async () => {
    const audio = new PassThrough();
    const chunks = atLiveEdge(audio, 'steady');

    audio.write(header);
    audio.end(samples(0, 8 * byteRate));

    await expect(rest(chunks)).resolves.toHaveLength(header.length + 8 * byteRate);
  });

  it('hands on a stream that ends inside its header', async () => {
    const audio = new PassThrough();
    const chunks = atLiveEdge(audio, 'steady');
    audio.end('RIFF');

    await expect(rest(chunks)).resolves.toEqual(Buffer.from('RIFF'));
  });

  it('fails when the stream does, after what had arrived', async () => {
    const audio = new PassThrough();
    const chunks = atLiveEdge(audio, 'steady');
    audio.write(header);
    await expect(chunks.next()).resolves.toEqual({ done: false, value: header });
    const next = chunks.next();
    audio.destroy(new Error('gone'));

    await expect(next).rejects.toThrow('gone');
  });
});
