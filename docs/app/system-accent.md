# The accent colour of the operating system

The accent setting has a choice `system` next to a preset, a custom colour and `auto` (the cover that plays). It shows the accent colour that the user set in the operating system and follows it while the app runs. The colour goes through `accentTokens` and `readableAccent` like any picked colour, so the contrast rules of the theme hold: a light system accent is darkened on the light theme until it reads as text.

## Where the colour comes from

CSS is not the source. `accent-color: auto` and the `AccentColor` keyword take the value of the system in Chromium on Windows and macOS only, and not on Linux, so the colour is read in the main process on every system and sent to the page. (Not tried in the Electron 45 that ships: the app does not use the keyword, so nothing depends on it.)

| System | Read with | Change |
| --- | --- | --- |
| Windows | `systemPreferences.getAccentColor()` (`rrggbbaa`) | `accent-color-changed` |
| macOS | `systemPreferences.getAccentColor()` | `subscribeNotification('AppleColorPreferencesChangedNotification')`, then it reads again |
| Linux | `org.freedesktop.portal.Settings.ReadOne('org.freedesktop.appearance', 'accent-color')` on the session bus | the `SettingChanged` signal for the same namespace and key |
| other | none | none |

The portal value is `(ddd)`, the three channels from 0 to 1. A value outside that range means that the user has no accent, as does an error: a portal older than 1.18 has no such key, and so does a desktop without a portal (the answer is `NotFound`). The key is there from xdg-desktop-portal 1.18 with a backend that fills it: GNOME 47 or later and a recent KDE Plasma. A Flatpak reaches the portal as it is.

On Linux the service uses `@homebridge/dbus-native`, as [MPRIS](mpris.md) does, so no native module is added.

## In the code

- `electron/services/system-accent/system-accent.ts`: `startSystemAccent(onChange)` gives `current()` and `close()`. `portalAccent` and `electronAccent` turn what the system answers into `#rrggbb` or undefined.
- `electron/listeners/register-system-accent-listeners.ts`: sends `SYSTEM_ACCENT` to the main window when the colour changes and when the service is up, and answers `SYSTEM_ACCENT_GET` from the page. A read that throws is logged, never thrown into the main process.
- `client/hooks/use-system-accent.ts`: asks while the setting is `system`, validates the payload with `systemAccentSchema` (`shared/schemas/system-accent.ts`) and follows the changes. The backend has no way to take a listener off, so a hook that is off ignores what it hears.
- `client/components/layout/theme-provider/ThemeProvider.tsx` uses it for the accent properties, and `ThemeSelect` shows the button.

## No accent from the system

Where the system gives none, the default accent (`defaultAccent`) shows, and the settings tile says so under the colours (`theme.systemAccentMissing`).

## Checks by hand

The unit tests mock Electron and the bus; `register-system-accent-listeners.integration.test.ts` runs the listener and the service of every system, with a portal message that went over the wire through the real marshalling of `@homebridge/dbus-native`. By hand: on Linux the portal read was run against the real session bus of a KDE desktop and answered `(0.506, 0.271, 0.192)`, which is `#814531`. Windows, macOS and a GNOME desktop with an accent have not been tried yet: change the accent in the system settings with the setting on `system` and see that the app follows without a restart.
