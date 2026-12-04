# Hermes project hooks

The guards of `.claude/hooks/` also run in Hermes, through the plugin
[hermes-project-hooks](https://github.com/Koeroesi86/hermes-project-hooks), which reads the `hooks:` block of
`.hermes/config.yaml` (the format of Hermes shell hooks) and runs it for every session in this repository.

## Install

```bash
hermes plugins install Koeroesi86/hermes-project-hooks --enable
hermes project-hooks list      # in this repository: the hooks and whether each is approved
hermes project-hooks approve   # asks first; an edit of a script asks again
```

A hook is code from the repository, so nothing runs before you approve it. Approval is tied to the command and the
SHA-256 of the scripts it names (`hermes project-hooks revoke` takes it back).

## What is covered

`.hermes/config.yaml` runs these `.claude/hooks/` scripts before the `terminal` tool, which is `Bash` of Claude Code:
`guard-bash.sh`, `guard-output.sh`, `edit-nudge.sh`, `push-gate.sh` and `fallow-gate.sh`. They read `tool_input.command`
and `session_id` of the payload, which Hermes sends in the same fields. `guard-bash.sh` and `push-gate.sh` are
`fail_closed`: a failing hook blocks the command.

Not covered, because the scripts read `tool_input.file_path` of Claude Code and the file tools of Hermes
(`read_file`, `write_file`, `patch`) send `path`: `guard-read.sh`, `guard-edit.sh`, `guard-comments.sh`,
`guard-test-tier.sh`. Also not covered: `no-ascii-preview.sh` (`AskUserQuestion`), `context-nudge.sh`,
`repeat-failure.sh` and the SessionStart scripts, which have no counterpart in the plugin. Port a script by making it
read both fields, then add it to `.hermes/config.yaml`.

## Check

Run `hermes project-hooks list` in the repository, approve, and let the agent run a git commit with the flag that
skips the hooks: the terminal tool is blocked with the message of `guard-bash.sh`. The earlier
`.hermes/plugins/claude-hooks` plugin is removed; take `claude-hooks` out of `plugins.enabled` of
`~/.hermes/config.yaml`.
