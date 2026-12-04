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
