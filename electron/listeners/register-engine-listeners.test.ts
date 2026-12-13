import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ListenerContext } from './listener-context';
import registerEngineListeners from './register-engine-listeners';

const mocks = vi.hoisted(() => ({
  handlers: new Map<string, (event: unknown, payload?: unknown) => void>(),
  send: vi.fn(),
  player: {
    load: vi.fn(async (): Promise<boolean | undefined> => true),
    queue: vi.fn(async () => true),
    unqueue: vi.fn(),
    play: vi.fn(),
    pause: vi.fn(),
    stop: vi.fn(),
    control: vi.fn(),
    close: vi.fn(),
  },
  exit: (() => {}) as (code: number | null) => void,
  starts: vi.fn(),
  logError: vi.fn(),
}));

vi.mock('electron', () => ({
  app: { on: (event: string, handler: () => void) => mocks.handlers.set(event, handler) },
  ipcMain: { on: (channel: string, handler: () => void) => mocks.handlers.set(channel, handler) },
}));
vi.mock('../services/engine/engine', () => ({
  startEngine: () => {
    mocks.starts();
    return { exited: new Promise((resolve) => (mocks.exit = resolve)) };
  },
}));
vi.mock('../services/engine/engine-player', () => ({ createEnginePlayer: () => mocks.player }));
vi.mock('../utils/log-error', () => ({ logError: mocks.logError }));

const command = (payload: unknown) => mocks.handlers.get('ENGINE_COMMAND')?.({}, payload);
const settle = () => new Promise((resolve) => setTimeout(resolve));
const window = { once: vi.fn(), off: vi.fn(), webContents: { send: mocks.send, isDestroyed: () => false } };

beforeEach(() => {
  vi.clearAllMocks();
  mocks.handlers.clear();
  registerEngineListeners({ windows: { main: window }, radio: {} } as unknown as ListenerContext);
});

describe('registerEngineListeners', () => {
  it('starts one engine, with the first command', () => {
    expect(mocks.starts).not.toHaveBeenCalled();
    command({ cmd: 'play' });
    command({ cmd: 'pause' });

    expect(mocks.starts).toHaveBeenCalledOnce();
    expect(mocks.player.play).toHaveBeenCalledOnce();
    expect(mocks.player.pause).toHaveBeenCalledOnce();
  });

  it('gives each command to the player', () => {
    command({ cmd: 'load', path: '/a.flac', play: true });
    command({ cmd: 'queue', path: '/b.flac', gain: 0.5 });
    command({ cmd: 'unqueue' });
    command({ cmd: 'stop' });
    command({ cmd: 'seek', seconds: 3 });

    expect(mocks.player.load).toHaveBeenCalledWith('/a.flac', true);
    expect(mocks.player.queue).toHaveBeenCalledWith('/b.flac', 0.5);
    expect(mocks.player.unqueue).toHaveBeenCalledOnce();
    expect(mocks.player.stop).toHaveBeenCalledOnce();
    expect(mocks.player.control).toHaveBeenCalledWith({ cmd: 'seek', seconds: 3 });
  });

  it('stops the engine with its window, and starts another one for the next command', () => {
    command({ cmd: 'play' });
    const closed = window.once.mock.calls[0][1];
    closed();
    command({ cmd: 'play' });

    expect(mocks.player.close).toHaveBeenCalledOnce();
    expect(mocks.starts).toHaveBeenCalledTimes(2);
  });

  it('refuses what is not a command', () => {
    command({ cmd: 'quit' });

    expect(mocks.starts).not.toHaveBeenCalled();
    expect(mocks.logError).toHaveBeenCalledOnce();
  });

  it('says which track could not be loaded', async () => {
    mocks.player.load.mockResolvedValueOnce(false).mockRejectedValueOnce(new Error('gone'));
    command({ cmd: 'load', path: '/a.flac', play: true });
    command({ cmd: 'load', path: '/b.flac', play: true });
    await settle();

    expect(mocks.send).toHaveBeenCalledWith('ENGINE_EVENT', { event: 'loadFailed', path: '/a.flac' });
    expect(mocks.send).toHaveBeenCalledWith('ENGINE_EVENT', { event: 'loadFailed', path: '/b.flac' });
  });

  it('says nothing of a load that another one replaced', async () => {
    mocks.player.load.mockResolvedValueOnce(undefined);
    command({ cmd: 'load', path: '/a.flac', play: true });
    await settle();

    expect(mocks.send).not.toHaveBeenCalled();
  });

  it('tells that the engine ended, and starts another one with the next command', async () => {
    command({ cmd: 'play' });
    mocks.exit(1);
    await settle();
    command({ cmd: 'play' });

    expect(mocks.send).toHaveBeenCalledWith('ENGINE_EVENT', { event: 'exited' });
    expect(mocks.starts).toHaveBeenCalledTimes(2);
  });

  it('closes the engine when the app quits, without a word to the page', async () => {
    command({ cmd: 'play' });
    mocks.handlers.get('will-quit')?.({});
    mocks.exit(0);
    await settle();

    expect(mocks.player.close).toHaveBeenCalledOnce();
    expect(mocks.send).not.toHaveBeenCalled();
  });
});
