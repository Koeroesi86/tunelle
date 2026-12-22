import { sessionBus } from '@homebridge/dbus-native';
import { systemPreferences } from 'electron';
import { z } from 'zod';
import { toHex } from '@shared/utils/to-hex';
import type { SystemAccent } from '@shared/schemas/system-accent';

// See docs/app/system-accent.md
export interface SystemAccentService {
  current: () => SystemAccent;
  close: () => void;
}

const portal = {
  path: '/org/freedesktop/portal/desktop',
  destination: 'org.freedesktop.portal.Desktop',
  interface: 'org.freedesktop.portal.Settings',
};
const appearance = 'org.freedesktop.appearance';
const accentKey = 'accent-color';

const channel = z.number().min(0).max(1);
/** What the bus gives for the variant of `(ddd)`: its signature, then the value in a list */
const portalVariant = z.tuple([z.unknown(), z.tuple([z.tuple([channel, channel, channel])])]);

/** The signal of a setting that changed, for the accent only: the namespace, the key and the new value */
const settingChanged = z.object({
  interface: z.literal(portal.interface),
  member: z.literal('SettingChanged'),
  body: z.tuple([z.literal(appearance), z.literal(accentKey), z.unknown()]),
});

/** The accent of a portal variant, undefined where the colour is out of range (the portal says so for no accent) or not a colour */
export const portalAccent = (variant: unknown): SystemAccent => {
  const parsed = portalVariant.safeParse(variant);

  return parsed.success ? toHex(parsed.data[1][0].map((value) => value * 255)) : undefined;
};

/** The accent of `systemPreferences.getAccentColor()`, which is `rrggbbaa` */
export const electronAccent = (value: string): SystemAccent => (/^[0-9a-f]{8}$/i.test(value) ? `#${value.slice(0, 6).toLowerCase()}` : undefined);

const readElectron = (): SystemAccent => {
  try {
    return electronAccent(systemPreferences.getAccentColor());
  } catch (error) {
    console.error('The accent colour of the system was not read', error);
    return undefined;
  }
};

const startPreferences = (onChange: (accent: SystemAccent) => void): SystemAccentService => {
  const update = () => onChange(readElectron());
  const subscription = process.platform === 'darwin' ? systemPreferences.subscribeNotification('AppleColorPreferencesChangedNotification', update) : undefined;

  if (process.platform === 'win32') systemPreferences.on('accent-color-changed', update);

  return {
    current: readElectron,
    close: () => {
      if (subscription !== undefined) systemPreferences.unsubscribeNotification(subscription);
      if (process.platform === 'win32') systemPreferences.off('accent-color-changed', update);
    },
  };
};

const startPortal = async (onChange: (accent: SystemAccent) => void): Promise<SystemAccentService> => {
  const bus = sessionBus();
  let accent: SystemAccent;

  bus.connection.on('error', (error: unknown) => console.error('The accent colour of the desktop is not available', error));
  bus.connection.on('message', (message: unknown) => {
    const changed = settingChanged.safeParse(message);
    if (!changed.success) return;

    accent = portalAccent(changed.data.body[2]);
    onChange(accent);
  });

  await new Promise<void>((resolve, reject) =>
    bus.addMatch(`type='signal',interface='${portal.interface}',member='SettingChanged',path='${portal.path}'`, (error) =>
      error ? reject(new Error(error.message)) : resolve()
    )
  );
  // a portal older than 1.18 has no such key, which is no accent
  accent = await new Promise<SystemAccent>((resolve) =>
    bus.invoke({ ...portal, member: 'ReadOne', signature: 'ss', body: [appearance, accentKey] }, (error, reply) =>
      resolve(error ? undefined : portalAccent(reply))
    )
  );

  return { current: () => accent, close: () => bus.connection.end() };
};

/** Follows the accent colour of the system: Electron on Windows and macOS, the XDG Desktop Portal on Linux, none elsewhere */
export const startSystemAccent = async (onChange: (accent: SystemAccent) => void): Promise<SystemAccentService> => {
  if (process.platform === 'win32' || process.platform === 'darwin') return startPreferences(onChange);
  if (process.platform === 'linux') return startPortal(onChange);

  return { current: () => undefined, close: () => undefined };
};
