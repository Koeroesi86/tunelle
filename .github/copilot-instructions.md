# GitHub Copilot project instructions

This repository is Tunelle, an Electron lossless audio player: main process in `electron/`, renderer in `client/`, build scripts in `scripts/`.

`CLAUDE.md` is the source of truth for the checks, the conventions and the pull request rules, and `AGENTS.md` lists which file to read for which task. Read them first; the rules are not copied here.

## Core workflow

- Prefer the smallest relevant fix and keep changes scoped; every change goes through a pull request from a new branch, never to `master`.
- Verify before completion with `npx tsx scripts/checks/verify.ts` (lint, fallow, typecheck, unit and integration tests, Electronegativity, build). Do not claim success without its output.
- Say which checks you did not run: a pull request without **Not verified:** fails.
- Fix lint with `npm run lint:fix`, never `prettier --write`; never skip the git hooks.

## Tests

- Choose the tier first: unit; integration only for what a unit test cannot show; end to end only for what neither can. Each integration test and spec says why on its `// Needs the real …:` line (`docs/development/unit-tests.md`).
- The app code takes no parameter or default only so that a test can replace it; the test replaces the global or the module.

## Code and docs

- No `any` or casts; data that crosses a boundary has a Zod schema.
- User-facing text goes into `shared/locales/en.json`, never into a component.
- A comment block is at most 4 lines; longer reasoning goes into `docs/`.
