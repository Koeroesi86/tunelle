# The library database

The library is a SQLite database that the main process reads and writes with `node:sqlite`, which is part of the Node of Electron, so there is no addon to build or package. `connectDatabase` opens it, `executeQuery` runs one statement and `migrate` applies the [migrations](migrations.md). `executeQuery` returns a promise and rejects with the message of SQLite as a string, although the call under it is synchronous.

To see the Node and SQLite that the app runs on:

```sh
ELECTRON_RUN_AS_NODE=1 npx electron -p "process.versions.node + ' ' + process.versions.sqlite"
```

## Differences from `sqlite3`

The app used the `sqlite3` package before. `node:sqlite` has other defaults, and each of these changes behaviour without an error at build time:

| `node:sqlite` by default | What the app needs | Where |
| --- | --- | --- |
| Binds every number as REAL, so `5` is stored as `'5.0'` in a TEXT column | A 32 bit integer is bound as an integer (as a `BigInt`) | `execute-query.ts` |
| Throws on `undefined` and on a boolean | `NULL`, and `1` or `0` | `execute-query.ts` |
| Rows have no prototype | Plain objects | `execute-query.ts` |
| Enforces foreign keys | Off | `connect-database.ts` |
| Does not wait for a locked database | Waits 1 second | `connect-database.ts` |
| Refuses a string in double quotes | Allowed, as in the migrations a library has already seen | `connect-database.ts` |

A value that is not `null`, a boolean, a number, a string, a `BigInt` or bytes is refused with a `TypeError`.

## Results arrive in a later turn

`executeQuery` runs the statement at once and hands over its result with `setImmediate`, and `closeDatabase` resolves the same way. Without it a chain of queries is a chain of microtasks, which no event, timer or message gets in between.

It also keeps the app able to quit. `will-quit` is prevented until the database is closed, and `app.quit()` is called again then. If the close resolves in a microtask, that call happens while Electron is still emitting `will-quit`, is ignored, and the app stays running without a window. Symptom: `npm run smoke:packaged` prints `Smoke test passed` and does not end.

## The calls run on the main thread

`sqlite3` ran a statement on a thread of the libuv pool. `node:sqlite` runs it on the thread that asks, so the main process does nothing else while one statement runs.

Measured on 10 December 2026 with a library of 50,000 tracks in a file on a local disk, Fedora, Node 24.21.0. A stall is the longest time the event loop did not turn.

| What | `sqlite3` time | `sqlite3` stall | `node:sqlite` time | `node:sqlite` stall |
| --- | --- | --- | --- | --- |
| Scan, batches of 100 | 9253 ms | 8 ms | 8474 to 8494 ms | 30 to 32 ms |
| First page of 100 tracks | 6 ms | 5 ms | 4 to 5 ms | 2 ms |
| Page at offset 40,000, by title | 73 ms | 2 ms | 59 ms | 58 to 59 ms |
| Search | 40 ms | 15 ms | 28 to 30 ms | 27 to 29 ms |
| Paths of the whole library | 88 ms | 45 ms | 69 ms | 58 to 61 ms |
| Track list of the whole library | 376 ms | 257 ms | 322 to 341 ms | 238 to 243 ms |
| Sort keys of every track (once, after migrations 006 and 009) | 2093 ms | 116 ms | 1023 to 1126 ms | 69 to 87 ms |

The `sqlite3` column is one run, the `node:sqlite` column two. Everything is as fast or faster. What got worse is the stall of a single slow statement: a late page, a search and a batch of a scan now hold the main thread for as long as they run.

**Decision:** the calls stay on the main thread. The new stalls are under 60 ms at this size, and the longest one, the whole track list, is no longer than before (its rows are checked on the main thread either way). Moving the database into a worker or a `utilityProcess` would take the stalls off the main process, and is a change of its own: `executeQuery` already returns a promise, so its callers would not change.

To measure again, fill a database from `createTestDatabase(file)` with `addTracks`, and run a `setInterval` of 1 ms beside each call to find the longest gap between two ticks.
