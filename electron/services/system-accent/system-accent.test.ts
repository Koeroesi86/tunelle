import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { electronAccent, portalAccent, startSystemAccent } from './system-accent';

const mocks = vi.hoisted(() => ({
  preferences: {
    getAccentColor: vi.fn(),
    on: vi.fn(),
    off: vi.fn(),
    subscribeNotification: vi.fn(),
    unsubscribeNotification: vi.fn(),
  },
  bus: {
    connection: { on: vi.fn(), end: vi.fn() },
    addMatch: vi.fn(),
    invoke: vi.fn(),
  },
}));

vi.mock('electron', () => ({ systemPreferences: mocks.preferences }));
vi.mock('@homebridge/dbus-native', () => ({ sessionBus: () => mocks.bus }));

const variant = (...channels: number[]) => [[{ type: '(' }], [channels]];

const setPlatform = (platform: string) => Object.defineProperty(process, 'platform', { value: platform });

describe('portalAccent', () => {
  it('turns the colour of the portal, in 0 to 1 per channel, into hex', () => {
    expect(portalAccent(variant(0.5058823823928833, 0.2705882489681244, 0.1921568661928177))).toBe('#814531');
    expect(portalAccent(variant(0, 0, 0))).toBe('#000000');
    expect(portalAccent(variant(1, 1, 1))).toBe('#ffffff');
  });

  it.each([variant(-1, -1, -1), variant(2, 0, 0), variant(0.5, 0.5), [[], []], 'red', undefined, null])('has no accent for %j', (value) => {
    expect(portalAccent(value)).toBeUndefined();
  });
});

describe('electronAccent', () => {
  it('drops the alpha of rrggbbaa and gives lower case', () => {
    expect(electronAccent('0078D4FF')).toBe('#0078d4');
  });

  it.each(['', '0078d4', '#0078d4ff', 'zzzzzzzz'])('has no accent for %j', (value) => {
    expect(electronAccent(value)).toBeUndefined();
  });
});

describe('startSystemAccent', () => {
  const original = process.platform;
  const onChange = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.bus.addMatch.mockImplementation((_rule: string, callback: (error: null) => void) => callback(null));
  });

  afterEach(() => setPlatform(original));

  describe('on Windows', () => {
    beforeEach(() => {
      setPlatform('win32');
      mocks.preferences.getAccentColor.mockReturnValue('0078d4ff');
    });

    it('reads the accent of Electron and follows accent-color-changed', async () => {
      const service = await startSystemAccent(onChange);

      expect(service.current()).toBe('#0078d4');
      mocks.preferences.getAccentColor.mockReturnValue('e81123ff');
      mocks.preferences.on.mock.calls.find(([name]) => name === 'accent-color-changed')?.[1]();
      expect(onChange).toHaveBeenCalledWith('#e81123');
    });

    it('stops following when closed', async () => {
      const service = await startSystemAccent(onChange);

      service.close();
      expect(mocks.preferences.off).toHaveBeenCalledWith('accent-color-changed', mocks.preferences.on.mock.calls[0][1]);
    });

    it('has no accent, and does not throw, when Electron cannot read it', async () => {
      mocks.preferences.getAccentColor.mockImplementation(() => {
        throw new Error('no');
      });
      vi.spyOn(console, 'error').mockImplementation(() => undefined);

      expect((await startSystemAccent(onChange)).current()).toBeUndefined();
    });
  });

  describe('on macOS', () => {
    beforeEach(() => {
      setPlatform('darwin');
      mocks.preferences.getAccentColor.mockReturnValue('007affff');
      mocks.preferences.subscribeNotification.mockReturnValue(7);
    });

    it('reads the accent again when the notification of the colour preferences comes', async () => {
      const service = await startSystemAccent(onChange);

      expect(service.current()).toBe('#007aff');
      expect(mocks.preferences.subscribeNotification.mock.calls[0][0]).toBe('AppleColorPreferencesChangedNotification');
      mocks.preferences.getAccentColor.mockReturnValue('ff5257ff');
      mocks.preferences.subscribeNotification.mock.calls[0][1]();
      expect(onChange).toHaveBeenCalledWith('#ff5257');
    });

    it('unsubscribes when closed', async () => {
      (await startSystemAccent(onChange)).close();

      expect(mocks.preferences.unsubscribeNotification).toHaveBeenCalledWith(7);
    });
  });

  describe('on Linux', () => {
    beforeEach(() => {
      setPlatform('linux');
      mocks.bus.invoke.mockImplementation((_message: unknown, callback: (error: null, reply: unknown) => void) =>
        callback(null, variant(0, 0.4705882, 0.8313725))
      );
    });

    const signal = (value: unknown, key = 'accent-color', namespace = 'org.freedesktop.appearance') =>
      mocks.bus.connection.on.mock.calls.find(([name]) => name === 'message')?.[1]({
        interface: 'org.freedesktop.portal.Settings',
        member: 'SettingChanged',
        body: [namespace, key, value],
      });

    it('reads the accent of the portal', async () => {
      const service = await startSystemAccent(onChange);

      expect(mocks.bus.invoke.mock.calls[0][0]).toMatchObject({
        destination: 'org.freedesktop.portal.Desktop',
        interface: 'org.freedesktop.portal.Settings',
        member: 'ReadOne',
        body: ['org.freedesktop.appearance', 'accent-color'],
      });
      expect(service.current()).toBe('#0078d4');
    });

    it('listens for SettingChanged of the portal', async () => {
      await startSystemAccent(onChange);

      expect(mocks.bus.addMatch.mock.calls[0][0]).toContain("member='SettingChanged'");
    });

    it('follows a change of the accent, also to none', async () => {
      const service = await startSystemAccent(onChange);

      signal(variant(1, 0, 0));
      expect(onChange).toHaveBeenLastCalledWith('#ff0000');
      expect(service.current()).toBe('#ff0000');

      signal(variant(-1, -1, -1));
      expect(onChange).toHaveBeenLastCalledWith(undefined);
      expect(service.current()).toBeUndefined();
    });

    it.each([
      ['another key', 'color-scheme', 'org.freedesktop.appearance'],
      ['another namespace', 'accent-color', 'org.gnome.desktop'],
    ])('ignores a change of %s', async (_name, key, namespace) => {
      await startSystemAccent(onChange);

      signal(variant(1, 0, 0), key, namespace);
      expect(onChange).not.toHaveBeenCalled();
    });

    it('ignores another message of the bus', async () => {
      await startSystemAccent(onChange);

      mocks.bus.connection.on.mock.calls.find(([name]) => name === 'message')?.[1]({ interface: 'org.freedesktop.DBus', member: 'NameOwnerChanged', body: [] });
      expect(onChange).not.toHaveBeenCalled();
    });

    it('falls back to none with a portal older than 1.18, which answers an error', async () => {
      mocks.bus.invoke.mockImplementation((_message: unknown, callback: (error: object) => void) =>
        callback({ name: 'org.freedesktop.portal.Error.NotFound', message: 'no' })
      );

      expect((await startSystemAccent(onChange)).current()).toBeUndefined();
    });

    it('fails where the bus does not take the match, for the caller to report', async () => {
      mocks.bus.addMatch.mockImplementation((_rule: string, callback: (error: object) => void) => callback({ name: 'x', message: 'refused' }));

      await expect(startSystemAccent(onChange)).rejects.toThrow('refused');
    });

    it('closes the connection', async () => {
      (await startSystemAccent(onChange)).close();

      expect(mocks.bus.connection.end).toHaveBeenCalled();
    });
  });

  it('has no accent on another system', async () => {
    setPlatform('freebsd');

    expect((await startSystemAccent(onChange)).current()).toBeUndefined();
  });
});
