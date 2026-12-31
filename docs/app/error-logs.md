# Error logs

The app keeps its errors and warnings in files, so a problem can be looked into after it happened, without a terminal or the developer tools. The code is `electron/services/logs/error-log.ts`.

## Where

`logs/errors-<YYYY-MM-DD>.log` (the day in UTC) in the data folder of the app, the folder that also holds [the library](database.md):

| System | Folder |
| --- | --- |
| Linux | `~/.config/tunelle/logs` |
| Flatpak | `~/.var/app/<app id>/config/tunelle/logs` |
| Windows | `%APPDATA%\tunelle\logs` |
| macOS | `~/Library/Application Support/tunelle/logs` |

`TUNELLE_APP_DATA` moves the parent of the `tunelle` folder, and a development run (`npm run dev`) uses `tunelle-dev`.

## What

One entry per line, `<time> [main|page] <level>: <message>`, with the stack of an error on the lines after it.

- `main`: `console.error` and `console.warn` of the main process, uncaught exceptions, unhandled rejections, and renderer or utility processes that are gone. What the audio engine writes to its error output comes here too.
- `page`: the errors and warnings of the console of every page, which include uncaught errors and unhandled rejections, and a preload script that failed.

Not kept: what the utility processes (library reader, drive check) write to their own console.

## Limits

- Files of the last 3 days are kept; older ones are removed when the file of a new day starts.
- A file takes no more entries after 2 MB, so a repeating error does not fill the disk. An entry is cut after 8000 characters.
- Tokens, API keys, passwords and the credentials in an address are replaced by `***`. File paths and the names of servers and stations stay, so read a log before sharing it. Nothing is sent anywhere.
