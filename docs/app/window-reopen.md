# Closing and opening the window again (macOS)

On Linux and Windows closing the window quits the app. On macOS the app stays running (`window-all-closed` in `index.ts`), and a new window is opened by a click on the dock icon (`activate`), a second start or a file that is opened (`open-file`). While there is a window, the same three bring it forward.

No window is opened before the app has started (closing the window during the start still quits, see [startup](startup.md)) or once a quit has begun, as the database is closed on the way out.

## What follows the window

The listeners and the database are set up once. What is registered there must not hold on to the first window: it reads `windows.main` when it is called.

- **Per window**, set up in `openWindow` or `createWindow`: the maximize events (`electron/windows/window-maximize.ts`) and what `createWindow` binds. A listener on `app` that belongs to a window is removed on `closed` (`recover-renderer.ts`).
- **The start of the page:** `STARTUP_STATUS` is answered for the window of the moment (`startup-signal.ts`), so the new page mounts the player.
- **Opened files** wait while there is no page and are sent after the settings of the new one (see [opening files](open-files.md)).
- **The queue and the position** come back paused, from the saved settings and the snapshot the main process keeps (see [sleep and a crash of the page](system-events.md)).

## While there is no window

Playback ends with the page; to keep it going the window would have to be hidden instead of closed ([issue 132](https://github.com/Koeroesi86/tunelle/issues/132)). The [loudness measurement](loudness-background.md) goes on until the app quits. On the other systems it stops with the window, as its hidden window would keep the app running.

## Check

Unit tests cover the three ways to open the window (`index.test.ts`). On a Mac: play a track, close the window, put the Mac to sleep and wake it (no error), click the dock icon, then play, maximize twice and see the measurement count in the settings.
