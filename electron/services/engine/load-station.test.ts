import { PassThrough } from 'stream';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { openRadioStream } from '../../protocols/radio-proxy';
import { loadStation } from './load-station';
import { serveBytes } from './serve-bytes';

vi.mock('../../protocols/radio-proxy');
vi.mock('./serve-bytes');

const engine = { send: vi.fn(), sendData: vi.fn(), onEvent: vi.fn(), exited: Promise.resolve(0), close: vi.fn() };
const deps = { resolveStream: vi.fn(), onTitle: vi.fn(), onSampleRate: vi.fn(), onFailure: vi.fn() };
const uuid = '96062a9b-0601-11e8-ae97-52543be04c81';

const opened = () => {
  const audio = new PassThrough();
  vi.mocked(openRadioStream).mockResolvedValue({ contentType: 'audio/wav', audio });
  return audio;
};

describe('loadStation', () => {
  beforeEach(() => vi.resetAllMocks());

  it('serves the decode as it arrives, and ends it with the load', async () => {
    const audio = opened();
    const load = new AbortController();

    await expect(loadStation(engine, uuid, load.signal, deps)).resolves.toBe(true);
    expect(serveBytes).toHaveBeenCalledWith(engine, uuid, { read: expect.any(Function) }, load.signal, undefined);
    audio.end('abc');
    const chunks = vi.mocked(serveBytes).mock.calls[0][2].read(0, Infinity, load.signal);
    await expect(chunks.next()).resolves.toEqual({ done: false, value: Buffer.from('abc') });
    load.abort();
    expect(audio.destroyed).toBe(true);
  });

  it('hands on the gain when the station is queued behind a track', async () => {
    opened();
    const load = new AbortController();

    await expect(loadStation(engine, uuid, load.signal, deps, { gain: 0.5 })).resolves.toBe(true);
    expect(serveBytes).toHaveBeenCalledWith(engine, uuid, { read: expect.any(Function) }, load.signal, { gain: 0.5 });
  });

  it('tells why a station did not start and closes its connection', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    vi.mocked(openRadioStream).mockRejectedValue(new Error('no audio'));

    await expect(loadStation(engine, uuid, new AbortController().signal, deps)).resolves.toBe(false);
    expect(deps.onFailure).toHaveBeenCalledWith(uuid, 'no audio');
    expect(vi.mocked(openRadioStream).mock.calls[0][1].aborted).toBe(true);
    expect(serveBytes).not.toHaveBeenCalled();
  });

  it('loads nothing when the load is over before the station answered, or the id is none', async () => {
    const audio = opened();

    await expect(loadStation(engine, uuid, AbortSignal.abort(), deps)).resolves.toBe(false);
    await expect(loadStation(engine, '../nonsense', new AbortController().signal, deps)).resolves.toBe(false);
    expect(audio.destroyed).toBe(true);
    expect(openRadioStream).toHaveBeenCalledOnce();
    expect(serveBytes).not.toHaveBeenCalled();
  });
});
