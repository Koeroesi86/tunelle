# Matching paths in the library

A query for the folders or tracks below a folder compares the start of the path with `GLOB`, not `LIKE`. See `toPathPrefix` in `electron/repositories/library-repository.ts`.

Symptom: with the folders `Music` and `music` side by side on Linux, removing one also removed the tracks of the other from the library, and the folder filter showed both.

Cause: `LIKE` of SQLite ignores the case of ASCII letters. `GLOB` compares them, as the check in memory (`isInsideFolder`) does. `GLOB` has no escape character: `*`, `?` and `[` of a folder name are each put in brackets.

Windows and macOS usually ignore the case of file names. There the paths of the tracks start with the folder path as it was stored, so they match it. A folder that was added again in another case is another folder to these queries.

Check: `electron/repositories/library-repository.integration.test.ts`.
