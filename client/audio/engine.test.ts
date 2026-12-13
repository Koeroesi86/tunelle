import { describe, expect, it, vi } from 'vitest';
import { getBackend, setBackend } from '../backend/backend';
import { listenToEngine, sendEngineCommand } from './engine';

describe('the channel of the native engine', () => {
  it('sends commands and listens once, to whoever listens now', () => {
    const send = vi.fn();
    const on = vi.fn();
    setBackend({ ...getBackend(), send, on });
    const first = vi.fn();
    const second = vi.fn();

    sendEngineCommand({ cmd: 'play' });
    listenToEngine(first);
    listenToEngine(second);
    on.mock.calls[0][1]({ event: 'ready' });
    listenToEngine(undefined);
    on.mock.calls[0][1]({ event: 'ready' });

    expect(send).toHaveBeenCalledExactlyOnceWith('ENGINE_COMMAND', { cmd: 'play' });
    expect(on).toHaveBeenCalledOnce();
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledExactlyOnceWith({ event: 'ready' });
  });
});
