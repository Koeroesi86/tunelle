# Agent instructions

Entry point for any coding agent, local models included. It is short on purpose: read the linked file for a topic only when the task touches it.

`CLAUDE.md` is the source of truth for the checks, the conventions and the pull request rules. Read it first; do not copy its rules anywhere else.

## Before and after a local model session

```sh
.claude/configs/local-agent.sh <client command>   # applies the limit, runs a client that stays in the foreground, restores the limit when it ends
# or by hand, for a client that detaches:
.claude/configs/gpu-power.sh on    # before the first model call: applies GPU_POWER_LIMIT and GPU_CLOCK_LIMIT from .env (empty = no throttling)
.claude/configs/gpu-power.sh off   # after the last one, also when the task failed: restores the saved limit and removes the clock cap
```

Load the model of the step first: `npx tsx scripts/local-agents/lm-preset.ts implement` for editing and running checks, `verify` for `verify-task`, `task-gaps` and `open-pr` (or the `load_preset` tool without a shell), and send the `reasoning` value it prints with each request (details in `docs/development/local-agents.md`).

## Read on demand

| Task touches | Read |
|---|---|
| anything (checks, layout, conventions, pull requests) | `CLAUDE.md` |
| tests | `.claude/rules/tests.md`, then `docs/development/unit-tests.md` |
| `client/**` | `.claude/rules/client.md` |
| `migrations/**` | `.claude/rules/migrations.md` |
| the `tunelle://app` protocol | `.claude/rules/protocol.md` |
| `.github/**` | `.claude/rules/workflows.md` |
| releases, packaging | `.claude/rules/releases.md` |
| LM Studio, Bionic, models per skill, power limit | `docs/development/local-agents.md` |
| a workflow with a skill (`check-ci`, `open-pr`, `plan`, `task-gaps`, `verify-change`, `verify-task`) | `.claude/skills/<name>/SKILL.md` |

## Hard rules (the Claude Code hooks enforce them, a local client has to keep them itself)

- Once per checkout: `git config core.hooksPath .githooks` (the git hooks keep the rules below for a push to `master`, `version`, shipped migrations, and run lint and typecheck before a push).
- Without a shell, run the checks through the command server (`.claude/configs/mcp-commands.sh`, tool `run_check` with `verify`).
- With a shell, `node`, `npm` or `npx` may be missing from the `PATH` (a desktop client has no nvm): put `.claude/configs/with-node.sh` in front of the command, for example `.claude/configs/with-node.sh npx tsx scripts/checks/verify.ts`.
- Never push to `master`, never skip the git hooks (`--no-verify`), never `prettier --write` (use `npm run lint:fix`).
- Never edit `version` of `package.json` or a migration that has shipped.
- A comment block is at most 4 lines; longer reasoning goes into `docs/`.
- Before saying a change is done: `npx tsx scripts/checks/verify.ts`, and say which checks you did not run (the **Not verified:** section of the pull request).

## Where things are

Do not guess these paths: a doc is in `docs/app/`, `docs/development/` or `docs/release/`, never in `docs/` itself.

| Looking for | Path |
|---|---|
| the API the renderer gets (`electronAPI`) | `electron/preload.ts` (there is no `electron-api.ts`) |
| the handlers of the main process | `electron/listeners/register-*-listeners.ts` |
| the renderer side of those calls | `client/backend/` |
| user-facing text | `shared/locales/en.json` |
| supported audio formats | `docs/app/supported-formats.md` |
| the FFmpeg build | `docs/development/ffmpeg-build.md` |
| the custom FFmpeg setting | removed; `docs/app/custom-ffmpeg.md` and `client/hooks/use-ffmpeg.ts` no longer exist |

A path that is not found: `git ls-files | grep <name>` before reading again.
