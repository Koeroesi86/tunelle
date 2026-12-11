import { PassThrough } from 'stream';
import { describe, expect, it, vi } from 'vitest';
import { serveRadio } from './radio-protocol';
import { openRadioStream } from './radio-proxy';

vi.mock('./radio-proxy', () => ({ openRadioStream: vi.fn() }));

const deps = { resolveStream: vi.fn(), onTitle: vi.fn(), onSampleRate: vi.fn(), onFailure: vi.fn() };

describe('serveRadio', () => {
  it.each([
    ['has ended already', () => AbortSignal.abort()],
    [
      'ends while the station is opened',
      () => {
        const controller = new AbortController();
        queueMicrotask(() => controller.abort());
        return controller.signal;
      },
    ],
  ])('opens the station with an aborted signal for a request that %s', async (_name, signal) => {
    vi.mocked(openRadioStream).mockImplementation(async () => ({ contentType: 'audio/mpeg', audio: new PassThrough() }));

    await serveRadio('abc-1', signal(), deps);

    expect(vi.mocked(openRadioStream).mock.lastCall?.[1].aborted).toBe(true);
  });

  it('answers 502 and aborts the opening of a station that fails, so the connection closes', async () => {
    vi.mocked(openRadioStream).mockRejectedValue(new Error('ffmpeg gave no audio'));

    const response = await serveRadio('abc-1', new AbortController().signal, deps);

    expect(response.status).toBe(502);
    expect(vi.mocked(openRadioStream).mock.lastCall?.[1].aborted).toBe(true);
  });

  it('tells the reason of a station that fails to start, and logs it', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    vi.mocked(openRadioStream).mockRejectedValue(new Error('The stream answered 404'));

    await serveRadio('abc-1', new AbortController().signal, deps);

    expect(deps.onFailure).toHaveBeenCalledWith('abc-1', 'The stream answered 404');
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('The stream answered 404'));
  });

  it('keeps a line break of the reason out of the log', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    vi.mocked(openRadioStream).mockRejectedValue(new Error('bad\nThe station forged did not start'));

    await serveRadio('abc-1', new AbortController().signal, deps);

    expect(warn.mock.lastCall?.[0]).not.toMatch(/[\r\n]/);
  });

  it('does not report a station as failed when the player left it', async () => {
    deps.onFailure.mockClear();
    vi.mocked(openRadioStream).mockRejectedValue(new Error('aborted'));

    await serveRadio('abc-1', AbortSignal.abort(), deps);

    expect(deps.onFailure).not.toHaveBeenCalled();
  });
});
