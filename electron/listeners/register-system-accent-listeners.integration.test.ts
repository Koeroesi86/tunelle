// Needs the real D-Bus wire format and the real service: the unit tests give the service hand-written replies, so they cannot show that what dbus-native reads from a message is what the parser takes, on each system
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { IpcMainEvent } from 'electron';
import { marshall, unmarshall } from '@homebridge/dbus-native/lib/message';
import type { ListenerContext } from './listener-context';

const mocks = vi.hoisted(() => ({
  listeners: new Map<string, (...args: unknown[]) => void>(),
  preferences: { getAccentColor: vi.fn(), on: vi.fn(), off: vi.fn(), subscribeNotification: vi.fn(), unsubscribeNotification: vi.fn() },
  bus: { connection: { on: vi.fn(), end: vi.fn() }, addMatch: vi.fn(), invoke: vi.fn() },
}));

vi.mock('electron', () => ({
  app: { on: vi.fn() },
  ipcMain: { on: (channel: string, listener: (...args: unknown[]) => void) => mocks.listeners.set(channel, listener) },
  systemPreferences: mocks.preferences,
}));
vi.mock('@homebridge/dbus-native', () => ({ sessionBus: () => mocks.bus }));

const portal = { path: '/org/freedesktop/portal/desktop', interface: 'org.freedesktop.portal.Settings' };

/** A message as the bus would deliver it: written to the wire and read again */
const overTheWire = (member: string, signature: string, body: unknown[]) => unmarshall(marshall({ type: 4, serial: 1, ...portal, member, signature, body }));

const accentVariant = (...channels: number[]) => ['(ddd)', channels];
const readReply = (...channels: number[]) => overTheWire('ReadOne', 'v', [accentVariant(...channels)]).body[0];
const changed = (...channels: number[]) => overTheWire('SettingChanged', 'ssv', ['org.freedesktop.appearance', 'accent-color', accentVariant(...channels)]);

describe('the accent of the system, from the listener to the window', () => {
  const original = process.platform;
  const main = { webContents: { send: vi.fn(), isDestroyed: () => false } };

  const register = async () => {
    const { default: registerSystemAccentListeners } = await import('./register-system-accent-listeners');
    registerSystemAccentListeners({ windows: { main, loading: null } } as unknown as ListenerContext);
  };

  const sent = () => main.webContents.send.mock.calls.map(([channel, accent]) => [channel, accent]);

  beforeEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
    mocks.listeners.clear();
    mocks.bus.addMatch.mockImplementation((_rule: string, callback: (error: null) => void) => callback(null));
  });

  afterEach(() => Object.defineProperty(process, 'platform', { value: original }));

  it('reads the portal on Linux and follows a SettingChanged that went over the wire', async () => {
    Object.defineProperty(process, 'platform', { value: 'linux' });
    mocks.bus.invoke.mockImplementation((_message: unknown, callback: (error: null, reply: unknown) => void) =>
      callback(null, readReply(0, 0.4705882, 0.8313725))
    );

    await register();
    await vi.waitFor(() => expect(sent()).toEqual([['SYSTEM_ACCENT', '#0078d4']]));

    mocks.bus.connection.on.mock.calls.find(([name]) => name === 'message')?.[1](changed(1, 0.5, 0));
    expect(sent().at(-1)).toEqual(['SYSTEM_ACCENT', '#ff8000']);

    mocks.bus.connection.on.mock.calls.find(([name]) => name === 'message')?.[1](changed(-1, -1, -1));
    expect(sent().at(-1)).toEqual(['SYSTEM_ACCENT', undefined]);
  });

  it.each([
    ['win32', 'accent-color-changed'],
    ['darwin', 'AppleColorPreferencesChangedNotification'],
  ])('reads Electron on %s and follows %s', async (platform, event) => {
    Object.defineProperty(process, 'platform', { value: platform });
    mocks.preferences.getAccentColor.mockReturnValue('0078d4ff');
    mocks.preferences.subscribeNotification.mockReturnValue(1);

    await register();
    await vi.waitFor(() => expect(sent()).toEqual([['SYSTEM_ACCENT', '#0078d4']]));

    mocks.preferences.getAccentColor.mockReturnValue('e81123ff');
    const follow =
      platform === 'win32'
        ? mocks.preferences.on.mock.calls.find(([name]) => name === event)
        : mocks.preferences.subscribeNotification.mock.calls.find(([name]) => name === event);
    follow?.[1]();
    expect(sent().at(-1)).toEqual(['SYSTEM_ACCENT', '#e81123']);
  });

  it('answers the page that asks, on each system', async () => {
    Object.defineProperty(process, 'platform', { value: 'win32' });
    mocks.preferences.getAccentColor.mockReturnValue('0078d4ff');
    const sender = { send: vi.fn(), isDestroyed: () => false };

    await register();
    await vi.waitFor(() => expect(main.webContents.send).toHaveBeenCalled());
    mocks.listeners.get('SYSTEM_ACCENT_GET')?.({ sender } as unknown as IpcMainEvent);

    expect(sender.send).toHaveBeenCalledWith('SYSTEM_ACCENT', '#0078d4');
  });
});
