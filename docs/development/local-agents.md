# Local agents (LM Studio, Bionic, Copilot)

The skills in `.claude/skills/` are plain markdown, so a local model can follow them too: Claude Code runs them with the model named in `SKILL.md`. Bionic looks for skills in `.agents/skills/`, which is a symlink to `.claude/skills/` (one copy, no drift). A client without skill support needs the file put in front of the model. The model is chosen in the client's interface.

[`AGENTS.md`](../../AGENTS.md) is the short entry point for any agent and lists which file to read for which task. [`.github/copilot-instructions.md`](../../.github/copilot-instructions.md) does the same for GitHub Copilot. Both point to `CLAUDE.md`; the rules are not copied.

The extra keys of the Claude Code frontmatter (`model`, `allowed-tools`, `context`) mean nothing to another client. The Claude Code hooks (`scripts/hooks/`) do not run there either: the git hooks below keep the main rules for any client, and CI is the check that stays.

## Which model for a skill

A suggestion, not a setting. The small model fits the skills that run a command and report the result, the large one those that judge.

| Skill | Claude Code (`model:` in `SKILL.md`) | Local suggestion |
|---|---|---|
| `check-ci` | sonnet | small (qwen3.5-9b) |
| `verify-change` | sonnet | small (qwen3.5-9b) |
| `open-pr` | sonnet | large (gemma-4-26b) |
| `task-gaps` | opus | large (gemma-4-26b) |
| `verify-task` | opus | large (gemma-4-26b) |

`handoff` is for Claude Code (it ends a session with `/clear`) and has no local use.

## Presets: context and thinking

The quant (qwen3.5-9b: Q4_K_S) is the file you load, and the client does not pick it. The context length is a load setting of LM Studio and Bionic, so something has to load the model again when the step changes. `npx tsx scripts/local-agents/lm-preset.ts implement|verify` does it through the native REST API of the server (`POST /api/v1/models/load` and `unload`; the `lms` CLI does not find the server of Bionic): it unloads the other model, loads the one of the step with flash attention on, and does nothing when that model already has the context. The command server offers the same as the tool `load_preset`, for a client without a shell. Nothing runs it by itself: the five skills (`check-ci`, `verify-change`: `implement`; `open-pr`, `task-gaps`, `verify-task`: `verify`) start with a line for a local model that tells it to load its preset, and `AGENTS.md` says the same, so it depends on the model following the instruction. A load takes 3 to 12 seconds.

| Setting | `implement` (editing code, `check-ci`, `verify-change`) | `verify` (`verify-task`, `task-gaps`, `open-pr`) |
|---|---|---|
| Model | qwen3.5-9b@q4_k_s | gemma-4-26b |
| Context Length | 16000 | 32000 (lower it when the load fails or VRAM is full) |
| `reasoning` of each request | `off` | `on` |

The URL (`LM_STUDIO_URL`, default `http://localhost:1234`), the model (a part of its name, with `@quant` when two files share a name), the context and the reasoning can be changed per step in `.env` (`.env.example` lists the names). The script only writes the result: the reasoning is not a load setting but a field of each request (`"reasoning": "off"` on `POST /api/v1/chat`; an OpenAI-style client sends it as it can), and the model must be told it. Tried on the server of Bionic: every model of the list accepts only `off` and `on` (`high` is refused, `reasoning_effort` is an unknown key); `off` gave `reasoning_output_tokens: 0`, and gemma-4-26b with `on` answered at 26 tokens/s with the 32000 context loaded. The load call has no field for the reasoning budget, the temperature or the K and V cache type: they stay at what you saved for the model in the app (Temperature 0.2 to 0.6, K and V cache Q8_0, CPU Thread Pool Size 4, Reasoning Budget 512 to 4096 are the values that worked).

A request for a model that is not loaded makes the server load it with the saved defaults (a context of 128000 and more for these models) or fail: load the preset first. Do not leave Context Length at the maximum of the model: the KV cache is allocated at load, it fills the RAM and the VRAM, and every prompt gets slower. Check with `nvidia-smi --query-gpu=memory.used --format=csv` after the load: when the model is fully offloaded, `llama-server` in `top` stays well below 400% CPU. Gemma-4-26b is 15 GB and does not fit 8 GB of VRAM: it runs partly on the CPU, which is warmer than the 9B.

## Give the model the repository

A client such as Bionic or LM Studio takes MCP servers (Bionic: Custom MCP, connection "On this computer"). Without one the model cannot read files:

| Field | Value |
|---|---|
| Command | the absolute path of [`.claude/configs/mcp-filesystem.sh`](../../.claude/configs/mcp-filesystem.sh) in your checkout |
| Arguments | none |

The script puts the newest Node 24 of nvm on the `PATH` and starts `@modelcontextprotocol/server-filesystem` for the repository it sits in. A plain `npx` as the command fails with `spawn npx ENOENT`: a desktop client does not get the `PATH` of your shell profile.

This server only reads and writes files. To let the model run the checks, add a second server, the command server:

| Field | Value |
|---|---|
| Command | the absolute path of [`.claude/configs/mcp-commands.sh`](../../.claude/configs/mcp-commands.sh) in your checkout |
| Arguments | none |

It runs `scripts/local-agents/mcp-commands.ts` (MCP over stdin and stdout) and offers a fixed list of tools, each with a fixed shape and no shell: `run_check` (`lint`, `lint_fix`, `fallow`, `typecheck`, `test`, `test_integration`, `verify`), `git_status`, `git_diff` (optional ref and path), `git_log`, `pr_checks` and `ci_failure`. The output is the last 120 lines. A ref or path that starts with `-` or contains `..` is refused, so the model can not turn `git diff` into an option such as `--output`. It can not commit, push, delete or write with `gh`: that stays with you. Add a tool with a line in `scripts/local-agents/tools.ts` and a row in its test.

A general shell server gives the model the run of the machine; add one only when you accept that. Then tell the model to read `AGENTS.md` and the `SKILL.md` of the skill.

A model with a shell tool of its own (Bionic, LM Studio) hits the same problem there: `npx: command not found`, because the client does not load your shell profile. [`.claude/configs/with-node.sh`](../../.claude/configs/with-node.sh) finds Node (the newest 24 of nvm, then any nvm version, fnm, volta, then the `PATH`) and runs the command with it: `.claude/configs/with-node.sh npx tsx scripts/checks/verify.ts`. It exits 127 with a message when it finds no Node. `AGENTS.md` and the `verify-change` skill tell the model to use it, and the `run_check` tool needs none of this.

## Git hooks

The Claude Code hooks block a push to `master`, a changed `version` and a changed migration that has shipped. For any other client the same rules are git hooks in [`.githooks/`](../../.githooks), which you switch on once per checkout:

```sh
git config core.hooksPath .githooks
```

| Hook | Blocks |
|---|---|
| `pre-commit` | a commit on `master`, a changed `version` in `package.json`, a changed or deleted migration that is in `electron/database/migrations-checksums.json` |
| `pre-push` | a push to `master`, and a push where `npm run lint` or `npm run typecheck` fails (not inside Claude Code: `push-gate.sh` runs them there) |

A client that skips git hooks skips these; the checks of the pull request still run.

## Power limit and clock cap

Local inference runs the GPU at full power. `GPU_POWER_LIMIT` (whole watts) and `GPU_CLOCK_LIMIT` (MHz) in `.env` (empty means off; `.env.example` says how to pick them; `.env` is not committed) are applied by [`gpu-power.sh`](../../.claude/configs/gpu-power.sh), NVIDIA only, with `sudo`:

| Command | Does |
|---|---|
| `gpu-power.sh on` | saves the current limit once and applies `GPU_POWER_LIMIT`; caps the clock at `GPU_CLOCK_LIMIT` |
| `gpu-power.sh off` | restores the saved limit, removes the clock cap |
| `gpu-power.sh status` | current limit and clock, configured values, saved original |

A laptop GPU often locks the power limit in its firmware: `nvidia-smi -pl 55` prints "not supported ... moving on" and exits 0, and `nvidia-smi --query-gpu=power.limit` says `[N/A]`. The script reads the limit back and fails with a message then. The clock cap (`nvidia-smi -lgc 0,<MHz>`) usually still works (tried on an RTX laptop GPU: 1980 MHz down to 1395 MHz with `GPU_CLOCK_LIMIT=1400`); lower clocks mean less power and heat, with less speed. Try it by hand first and undo it with `sudo nvidia-smi -rgc`.

`sudo` asks for a password on the terminal, which a desktop client can not answer. Allow only these commands without one (`sudo visudo -f /etc/sudoers.d/nvidia-power-limit`; `command -v nvidia-smi` shows the path, and `*` allows any value, which is fine on your own machine; leave out the line you do not use):

```
youruser ALL=(root) NOPASSWD: /usr/bin/nvidia-smi -pl *
youruser ALL=(root) NOPASSWD: /usr/bin/nvidia-smi -lgc *, /usr/bin/nvidia-smi -rgc
```

[`local-agent.sh`](../../.claude/configs/local-agent.sh) wraps a client: `.claude/configs/local-agent.sh <command>` applies the limit, runs the command, restores the limit when it ends (also after a crash or Ctrl-C) and passes the exit code on. It is for a client that stays in the foreground. A desktop launcher that detaches at once ends the wrapper at once, and the limit with it: use `on` before and `off` after the session by hand (`AGENTS.md` tells local agents the same). The limit resets on reboot.
