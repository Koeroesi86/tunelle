# Screenshots of the website

The pictures in `site/screenshots/` are retaken, not edited: `npm run build` and then `npm run screenshots` (`npm run screenshots -- -g songs` takes one; `SCREENSHOTS_OUT=<folder>` writes elsewhere). Linux draws headless and needs no display, Windows and macOS need their desktop.

They are taken with the Playwright setup of `e2e/` (the `screenshots` project, `e2e/screenshots/scenes.spec.ts`), the same pictures every time, from made-up data only, which `scripts/screenshots/screenshot-fixtures.ts` writes:

- generated tagged FLAC files with drawn covers, no real artists, covers or stations;
- a fake station directory through `TUNELLE_RADIO_DIRECTORY` whose stream names its cover in `StreamUrl`, otherwise the app looks one up online and may show someone else's art;
- a clean profile (`HOME` and `XDG_CONFIG_HOME`), English, reduced motion, the dark theme (`SCREENSHOTS_THEME=light` starts light), the window blur off so the window has the solid background of the theme, 1360×850, the pointer parked off the page, saved as WebP.

## A new picture

A new picture is a test in `e2e/screenshots/scenes.spec.ts`: the steps that click through the app, with the clock of the player held where the picture shows it, ending in `capture(page, name)`. The file it writes goes into `site/templates/index.html` (and its text into every `site/strings/*.json`), see [website.md](website.md).

The `settings` scene hides the About tile (the version of a development run) and the Custom ffmpeg tile: the latter shows the ffmpeg programs and the Flatpak runtime of the machine that takes the picture, so the picture would differ from machine to machine (seen when the first retake showed a runtime switch and the install steps).

A scene breaks silently, as CI runs none of them. Two causes found so far:

- A click times out on `element is not visible` although the locator resolved: a page that is being left was matched, such as the album title in a row of Songs. Click a tile with `albumTile`.
- An item of the sidebar is not found: the sidebar is an accordion, so open its group with `navigate` first.

The same setup takes the pictures of the layout at small sizes and checks them (`npm run screenshots -- small-windows`, not in CI), see [responsive-layout.md](responsive-layout.md).
