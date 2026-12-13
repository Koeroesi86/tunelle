import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { EngineEvent } from '@shared/schemas/engine';
import { logError } from '../../utils/log-error';
import { serveBytes } from './serve-bytes';

vi.mock('../../utils/log-error');

const fakeEngine = () => {
  const listeners = new Set<(event: EngineEvent) => void>();
  return {
    send: vi.fn(),
    sendData: vi.fn(),
    onEvent: (listener: (event: EngineEvent) => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    exited: Promise.resolve(0),
    close: vi.fn(),
    need: (offset: number, bytes: number, id = 1) => listeners.forEach((listener) => listener({ event: 'need', id, offset, bytes })),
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

const answered = async (engine: ReturnType<typeof fakeEngine>, offset: number, bytes: number, id?: number) => {
  const count = engine.sendData.mock.calls.length;
  engine.need(offset, bytes, id);
  await vi.waitFor(() => expect(engine.sendData).toHaveBeenCalledTimes(count + 1));
};

describe('serveBytes', () => {
  beforeEach(() => vi.resetAllMocks());

  it('loads with the size and reads on while the questions follow each other', async () => {
    const engine = fakeEngine();
    const track = source();
    serveBytes(engine, 'song.flac', track, new AbortController().signal);
    expect(engine.send).toHaveBeenCalledWith({ cmd: 'load', path: 'song.flac', size: 10 });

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

  it('reads anew after a seek and for another load, and stops the old read', async () => {
    const engine = fakeEngine();
    const track = source();
    serveBytes(engine, 'song.flac', track, new AbortController().signal);

    await answered(engine, 0, 3);
    await answered(engine, 8, 3);
    await answered(engine, 10, 3);
    await answered(engine, 0, 3, 2);
    expect(sent(engine)).toEqual([
      [0, 'abc'],
      [8, 'ij'],
      [10, ''],
      [0, 'abc'],
    ]);
    expect(track.read.mock.calls.map(([start]) => start)).toEqual([0, 8, 0]);
    expect(track.read.mock.calls[0][2].aborted).toBe(true);
  });

  it('sends no bytes for a read that fails', async () => {
    const engine = fakeEngine();
    const read = async function* (): AsyncGenerator<Buffer> {
      throw new Error('gone');
    };
    serveBytes(engine, 'song.flac', { size: 10, read }, new AbortController().signal);

    await answered(engine, 0, 3);
    expect(sent(engine)).toEqual([[0, '']]);
    expect(logError).toHaveBeenCalled();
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
    expect(engine.send).toHaveBeenCalledWith({ cmd: 'load', path: 'station', live: true });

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
