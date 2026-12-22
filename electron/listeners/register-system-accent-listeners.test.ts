import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { IpcMainEvent } from 'electron';
import type { ListenerContext } from './listener-context';

const mocks = vi.hoisted(() => ({
  listeners: new Map<string, (...args: unknown[]) => void>(),
  appListeners: new Map<string, () => void>(),
  startSystemAccent: vi.fn(),
}));

vi.mock('electron', () => ({
  app: { on: (event: string, listener: () => void) => mocks.appListeners.set(event, listener) },
  ipcMain: { on: (channel: string, listener: (...args: unknown[]) => void) => mocks.listeners.set(channel, listener) },
}));
vi.mock('../services/system-accent/system-accent', () => ({ startSystemAccent: mocks.startSystemAccent }));

describe('registerSystemAccentListeners', () => {
  const service = { current: vi.fn(), close: vi.fn() };
  const main = { webContents: { send: vi.fn(), isDestroyed: () => false } };
  let onChange: (accent: string | undefined) => void;

  const register = async (windows: object = { main, loading: null }) => {
    const { default: registerSystemAccentListeners } = await import('./register-system-accent-listeners');
    registerSystemAccentListeners({ windows } as unknown as ListenerContext);
    await vi.waitFor(() => expect(mocks.startSystemAccent).toHaveBeenCalled());
  };

  beforeEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
    mocks.listeners.clear();
    mocks.appListeners.clear();
    service.current.mockReturnValue('#0078d4');
    mocks.startSystemAccent.mockImplementation(async (listener: typeof onChange) => {
      onChange = listener;
      return service;
    });
  });

  it('sends the accent to the window once the service is up, and again on a change', async () => {
    await register();
    await vi.waitFor(() => expect(main.webContents.send).toHaveBeenCalledWith('SYSTEM_ACCENT', '#0078d4'));

    onChange('#e81123');
    expect(main.webContents.send).toHaveBeenLastCalledWith('SYSTEM_ACCENT', '#e81123');
  });

  it('answers the page that asks', async () => {
    await register();
    await vi.waitFor(() => expect(service.current).toHaveBeenCalled());
    const sender = { send: vi.fn(), isDestroyed: () => false };

    mocks.listeners.get('SYSTEM_ACCENT_GET')?.({ sender } as unknown as IpcMainEvent);
    expect(sender.send).toHaveBeenCalledWith('SYSTEM_ACCENT', '#0078d4');
  });

  it('answers none before the service is up', async () => {
    mocks.startSystemAccent.mockReturnValue(new Promise(() => undefined));
    await register();
    const sender = { send: vi.fn(), isDestroyed: () => false };

    mocks.listeners.get('SYSTEM_ACCENT_GET')?.({ sender } as unknown as IpcMainEvent);
    expect(sender.send).toHaveBeenCalledWith('SYSTEM_ACCENT', undefined);
  });

  it('sends nothing to a window that is not there or is closed', async () => {
    await register({ main: undefined, loading: null });
    await vi.waitFor(() => expect(service.current).toHaveBeenCalled());
    const closed = { send: vi.fn(), isDestroyed: () => true };

    mocks.listeners.get('SYSTEM_ACCENT_GET')?.({ sender: closed } as unknown as IpcMainEvent);
    expect(closed.send).not.toHaveBeenCalled();
    expect(main.webContents.send).not.toHaveBeenCalled();
  });

  it('does not throw when the accent cannot be read', async () => {
    await register();
    await vi.waitFor(() => expect(service.current).toHaveBeenCalled());
    service.current.mockImplementation(() => {
      throw new Error('no');
    });
    vi.spyOn(console, 'error').mockImplementation(() => undefined);

    expect(() => mocks.listeners.get('SYSTEM_ACCENT_GET')?.({ sender: main.webContents } as unknown as IpcMainEvent)).not.toThrow();
  });

  it('reports a service that does not start and goes on', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    mocks.startSystemAccent.mockRejectedValue(new Error('no bus'));

    await register();
    await vi.waitFor(() => expect(error).toHaveBeenCalled());
  });

  it('closes the service when the app quits', async () => {
    await register();
    await vi.waitFor(() => expect(service.current).toHaveBeenCalled());

    mocks.appListeners.get('will-quit')?.();
    expect(service.close).toHaveBeenCalled();
  });
});
