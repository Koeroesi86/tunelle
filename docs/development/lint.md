# Lint and formatting

`npm run lint` runs [Oxlint](https://oxc.rs/docs/guide/usage/linter.html) (`.oxlintrc.json`) and then `oxfmt --check` (`.oxfmtrc.json`). `npm run lint:fix` formats with [Oxfmt](https://oxc.rs/docs/guide/usage/formatter.html) and then applies the fixes of Oxlint. Neither needs a cache.

Oxfmt replaced Prettier with the same options and no file reformatted. Its `ignorePatterns` leave only `.ts` and `.tsx` in (`*`, then `!*/`, `!*.ts`, `!*.tsx`), as a bare `oxfmt` otherwise rewrites the Markdown, JSON and YAML too. Check with `npx oxfmt --list-different`, which writes nothing. It is before 1.0, so an update can change the output, and `npm run lint` fails on the pull request of that update.

Oxlint has its own parser and does not import `typescript`, so lint does not depend on the TypeScript version of the build. It replaced ESLint for that reason: typescript-eslint does not accept TypeScript 7.

- Every category is off (`categories.correctness`), so only the rules that are listed run. A new rule is added to `rules` or to an override.
- `jsx-a11y` rules are listed one by one with their options in the override of `client/**/*.tsx`.
- One line is exempted with `oxlint-disable-next-line <rule> -- <reason>`. A directive that no longer exempts anything is reported as a warning.
- No type-aware rules run. They would need `oxlint-tsgolint`.

## Differences from the ESLint setup

`jsx-a11y/control-has-associated-label` has no `includeRoles` option in Oxlint 1.97, and an unknown option stops it with `Failed to build configuration`. ESLint was given `alert` and `dialog` there.

## Checking a rule

A clean run does not show that a rule is on. Write a file that breaks it in a path the override covers, run `npx oxlint <file>`, and delete the file.
