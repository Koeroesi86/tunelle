import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { EngineEvent } from '@shared/schemas/engine';
import { logError } from '../../utils/log-error';
import { serveBytes } from './serve-bytes';

vi.mock('../../utils/log-error');

const fakeEngine = () => {
  const listeners = new Set<(event: EngineEvent) => void>();
  const send = vi.fn();
  return {
    send,
    sendData: vi.fn(),
    onEvent: (listener: (event: EngineEvent) => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    exited: Promise.resolve(0),
    close: vi.fn(),
    /** Asks for the bytes of the load that was last sent */
    need: (offset: number, bytes: number, id: number = send.mock.lastCall?.[0].id) =>
      listeners.forEach((listener) => listener({ event: 'need', id, offset, bytes })),
  };
};

const whole = Buffer.from('abcdefghij');

/** Gives three bytes at a time, and remembers from where it was read */
const source = () => {
  const read = vi.fn(async function* (start: number, end: number, _signal: AbortSignal) {
    for (let at = start; at <= end; at += 3) yield whole.subarray(at, Math.min(at + 3, end + 1));
  });
  return { size: whole.length, read };
};

const sent = (engine: ReturnType<typeof fakeEngine>) => engine.sendData.mock.calls.map(([, offset, bytes]) => [offset, bytes.toString()]);

const answered = async (engine: ReturnType<typeof fakeEngine>, offset: number, bytes: number) => {
  const count = engine.sendData.mock.calls.length;
  engine.need(offset, bytes);
  await vi.waitFor(() => expect(engine.sendData).toHaveBeenCalledTimes(count + 1));
};

describe('serveBytes', () => {
  beforeEach(() => vi.resetAllMocks());

  it('loads with the size and reads on while the questions follow each other', async () => {
    const engine = fakeEngine();
    const track = source();
    serveBytes(engine, 'song.flac', track, new AbortController().signal);
    expect(engine.send).toHaveBeenCalledWith({ cmd: 'load', path: 'song.flac', id: expect.any(Number), size: 10 });

    await answered(engine, 0, 2);
    await answered(engine, 2, 8);
    await answered(engine, 3, 8);
    expect(sent(engine)).toEqual([
      [0, 'ab'],
      [2, 'c'],
      [3, 'def'],
    ]);
    expect(track.read).toHaveBeenCalledOnce();
  });

  it('reads anew after a seek, and stops the old read', async () => {
    const engine = fakeEngine();
    const track = source();
    serveBytes(engine, 'song.flac', track, new AbortController().signal);

    await answered(engine, 0, 3);
    await answered(engine, 8, 3);
    await answered(engine, 10, 3);
    expect(sent(engine)).toEqual([
      [0, 'abc'],
      [8, 'ij'],
      [10, ''],
    ]);
    expect(track.read.mock.calls.map(([start]) => start)).toEqual([0, 8]);
    expect(track.read.mock.calls[0][2].aborted).toBe(true);
  });

  it('answers only the questions of its own load, as the queued track is read at the same time', async () => {
    const engine = fakeEngine();
    const [current, queued] = [source(), source()];
    serveBytes(engine, 'song.flac', current, new AbortController().signal);
    serveBytes(engine, 'song.flac', queued, new AbortController().signal, { gain: 0.5 });
    const [first, second] = engine.send.mock.calls.map(([command]) => command);
    expect(second).toMatchObject({ next: { gain: 0.5 } });
    expect(second.id).not.toBe(first.id);

    await answered(engine, 0, 3);

    expect(engine.sendData).toHaveBeenCalledWith(second.id, 0, Buffer.from('abc'));
    expect(current.read).not.toHaveBeenCalled();
  });

  it('says that a track that stops before its size failed, and does not end it', async () => {
    const engine = fakeEngine();
    const read = async function* () {
      yield Buffer.from('abc');
    };
    const failed = vi.fn();
    serveBytes(engine, 'song.flac', { size: 10, read }, new AbortController().signal, undefined, failed);

    await answered(engine, 0, 3);
    engine.need(3, 3);
    await vi.waitFor(() => expect(failed).toHaveBeenCalledOnce());
    expect(sent(engine)).toEqual([[0, 'abc']]);
  });

  it('logs a read that throws and says that it failed', async () => {
    const engine = fakeEngine();
    const read = async function* (): AsyncGenerator<Buffer> {
      throw new Error('gone');
    };
    const failed = vi.fn();
    serveBytes(engine, 'song.flac', { size: 10, read }, new AbortController().signal, undefined, failed);

    engine.need(0, 3);
    await vi.waitFor(() => expect(failed).toHaveBeenCalledOnce());
    expect(logError).toHaveBeenCalled();
    expect(engine.sendData).not.toHaveBeenCalled();
  });

  it('loads a stream of no size as live, and tells nothing of a read that was ended', async () => {
    const engine = fakeEngine();
    let fail: (error: Error) => void = () => undefined;
    const read = async function* (): AsyncGenerator<Buffer> {
      yield whole;
      await new Promise((_resolve, reject) => (fail = reject));
    };
    const load = new AbortController();
    serveBytes(engine, 'station', { read }, load.signal);
    expect(engine.send).toHaveBeenCalledWith({ cmd: 'load', path: 'station', id: expect.any(Number) });

    await answered(engine, 0, 100);
    engine.need(10, 100);
    await new Promise(setImmediate);
    load.abort();
    fail(new Error('the stream was destroyed'));
    await new Promise(setImmediate);
    expect(sent(engine)).toEqual([[0, 'abcdefghij']]);
    expect(logError).not.toHaveBeenCalled();
  });

  it('answers nothing once the signal aborts', async () => {
    const engine = fakeEngine();
    const track = source();
    const load = new AbortController();
    serveBytes(engine, 'song.flac', track, load.signal);

    engine.need(0, 3);
    load.abort();
    engine.need(3, 3);
    await new Promise(setImmediate);
    expect(engine.sendData).not.toHaveBeenCalled();
    expect(track.read).toHaveBeenCalledOnce();
  });
});
