# Hermes project hooks

The guards of `scripts/hooks/` run in Claude Code (wired in `.claude/settings.json`) and in Hermes, through the plugin
[hermes-project-hooks](https://github.com/Koeroesi86/hermes-project-hooks), which reads the `hooks:` block of
`.hermes/config.yaml` (the format of Hermes shell hooks) and runs it for every session in this repository.

## Install

```bash
hermes plugins install Koeroesi86/hermes-project-hooks --enable
hermes project-hooks list      # in this repository: the hooks and whether each is approved
hermes project-hooks approve   # asks first; an edit of a script asks again
```

A hook is code from the repository, so nothing runs before you approve it. Approval is tied to the command and the
SHA-256 of the scripts it names, not of the files they call (`hermes project-hooks revoke` takes it back).
`push-gate.sh` runs the checks before a push and takes minutes: Hermes stops a `pre_tool_call` hook after
`plugins.hook_callback_timeout` of `~/.hermes/config.yaml` (30 seconds by default) and blocks the tool, so set it to
`300` or more.

## Same scripts, two tools

| Claude Code (`.claude/settings.json`) | Hermes (`.hermes/config.yaml`) | Scripts |
| --- | --- | --- |
| `Bash` | `terminal` | `guard-bash`, `guard-output`, `edit-nudge`, `push-gate`, `fallow-gate` |
| `Read` | `read_file` | `guard-read` |
| `Edit`, `Write` | `write_file`, `patch` | `guard-edit`, `guard-comments`, `guard-test-tier` |

A script reads the arguments of the tool call in `tool_input`: `command` for both shells, and for the file tools
`file_path` of Claude Code or `path` of Hermes (a relative path is taken from `cwd` of the payload).
`scripts/checks/test-tier-reason.ts` accepts both too. A new guard reads both fields and gets a case for each in
`scripts/hooks/hooks.integration.test.ts`. `guard-edit.sh` and the two shell guards that must not fail open are
`fail_closed` in Hermes.

## Not in Hermes

- `no-ascii-preview.sh`: Hermes has no question tool with previews.
- `context-nudge.sh` and `repeat-failure.sh`: they read the transcript and the failure event of Claude Code, and the
  plugin can not add text after a tool call.
- `session-node.sh` and `session-state.sh`: they write to `CLAUDE_ENV_FILE`; the plugin runs a hook per event, but
  has no way to set the environment of the session. Start Hermes with Node 24 on `PATH`.
- The V4A patch of `patch` (the `patch` argument, not `old_string` and `new_string`) is not read by the guards that
  look at the new text.

## Check

Run `hermes project-hooks list` in the repository, approve, and let the agent run a git commit with the flag that
skips the hooks: the terminal tool is blocked with the message of `guard-bash.sh`. Ask it to write to a shipped
migration: `write_file` is blocked by `guard-edit.sh`. The earlier `.hermes/plugins/claude-hooks` plugin is removed;
take `claude-hooks` out of `plugins.enabled` of `~/.hermes/config.yaml`.

## The commit footer

`commit-footer.sh` (only in Hermes) answers `{"action": "modify"}` for a `git commit` that has `-m` and adds
`-m 'Model used: <model>'`, so the message ends with the footer: no name, no e-mail address. The model is
`HERMES_MODEL`, else `model.default` of `$HERMES_HOME/config.yaml`. It does nothing for a commit with `-F`, a
commit that follows or precedes another command (`git add . && git commit …`: the argument would land on the
wrong command) and a message that has the footer. Git trailers do not fit: the key `Model used` has a space, which
`git commit --trailer` turns into `Model used: X:`.

## Settings of the profile

They live in `~/.hermes/config.yaml`, not in the repository; the repository only says which.

- **Project skills.** Hermes reads `<root>/.agents/skills` (a symlink to `.claude/skills/`) and
  `<root>/.hermes/skills` by itself, but only for a repository that is in `skills.trusted_project_dirs`, so add the
  path of the clone there. `/verify-change` and `/check-ci` gave `unsupported_command` in the first session, before
  the symlink and the trust entry existed; later sessions loaded them. Hermes imports the skills of `~/.claude` only
  (`import-sync.json`), not those of a project. A project skill wins over a profile skill of the same name.
- **Context.** `llama-server` runs 4 slots on one shared pool (`n_slots = 4`, `kv_unified`; `ctx-size = 98304` in
  `runtimes/llamacpp/presets.ini`). On Dec 4 the main session and a `bg-review` request failed with "Context size has
  been exceeded" within 20 ms of each other at 37,000 to 54,000 tokens each, which fits requests sharing the pool
  (not confirmed in the slot logs). Hermes raises the `compression.threshold` of a window under 512K to 0.75, about
  73,700 tokens: too late for two requests. Set `compression.threshold_tokens` (fires at the lower of the two) to
  half the pool, 48,000. Running the server with `--parallel 1`, or no background review, would allow about 65,000.
- **Slots.** `parallel = 1` in the `[MiniCPM5-2B-Q8_0]` section of `runtimes/llamacpp/presets.ini` gives one request the whole 98,304-token pool (restart `llama-server` after the change; Hermes writes this file and may regenerate it, which drops the line). Output limits are not a Hermes setting (the config says they belong to the provider); 17 "truncated by the output length limit" lines of `agent.log` are unexplained, and sharing the pool with other requests is one suspect, not a finding.

## The plan and the guards for what the logs showed

The local model lost its place after each compaction ("keep implementing …" asked three times; a summary taken for a
new task), read paths that do not exist (`docs/ffmpeg-build.md`, `electron-api.ts`) and sent a `patch` whose
`old_string` equals `new_string`.

- `plan-context.sh` (`pre_llm_call`, Hermes) answers `{"context": …}`: the first 4,000 characters of
  `.hermes/plans/<branch with / as ->.md` on every turn, and once per session the branch, the commits ahead, the
  uncommitted files and the pull request (what `session-state.sh` says in Claude Code). The `plan` skill writes the file
  (git-ignored) before editing; its last step is `verify-change`.
- `guard-read.sh` blocks a path that does not exist when a tracked file has that name, and lists the matches.
- `guard-edit.sh` blocks an edit whose old and new text are the same.

Check: in Hermes, `hermes project-hooks list`, approve, start a session on a branch without a plan: the model gets the
branch line and "No plan file". The hooks are tested in `scripts/hooks/hooks.integration.test.ts`; whether a 2B model
follows the plan better is not measured.

## OpenCode

`.opencode/plugins/project-hooks.ts` runs the same scripts in OpenCode, which loads a file of that folder with no entry
in `opencode.json`. The logic is `scripts/hooks/opencode-hooks.ts`: for a tool call it runs the scripts of `rules` (the
order and scope of `pre_tool_call` in `.hermes/config.yaml`) with the Claude-style payload on stdin. Exit code 2 blocks
with the message of the script, any other failure blocks only a `failClosed` rule, and `{"action":"modify","args":{…}}`
on stdout replaces the arguments (the commit footer). `plan-context.sh` runs before every model call and its text is
added to the system prompt.

| OpenCode tool | `tool_input` | Scripts |
| --- | --- | --- |
| `shell` | `command` | the same as `terminal` |
| `read` | `path`, `limit`, `offset` | `guard-read` |
| `edit`, `write` | `path`, `oldString` as `old_string`, `newString` as `new_string`, `content` | `guard-edit`, `guard-comments`, `guard-test-tier` |

What took a while to find, on OpenCode 2.4.2:

- The plugin is `export default Plugin.define({ id, setup(ctx) })` with `import { Plugin } from '@opencode/plugin'`,
  which the program provides. The old form (a function that returns `"tool.execute.before"`) loads but is never called.
  The types of `@opencode-ai/plugin` in `~/.opencode` are older, so `.opencode/` is not in `tsconfig`.
- `ctx.tool.hook('execute.before', …)` blocks a call by throwing, and `event.input = …` replaces the arguments.
  `ctx.session.hook('context', …)` has `event.model`, which is how `AGENT_MODEL` reaches `commit-footer.sh`.
- `opencode run` and `opencode models` fail with "port already in use" while the background service runs: add
  `--standalone`.

Check: `opencode run --standalone -m <model>` with a prompt that runs a `shell` command the guards block (see the cases
in `scripts/hooks/hooks.integration.test.ts`) shows `guard-bash: blocked`. The runner is tested there; the plugin file,
which wires it to OpenCode, was tried by hand only.
