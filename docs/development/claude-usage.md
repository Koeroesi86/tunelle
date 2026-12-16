# Keeping the usage of Claude Code down

An analysis of 197 sessions (Oct 17 to Nov 9, 2026) showed where the usage goes, with approximate weights (cache read 0.1, one hour cache write 2, output 5, input 1):

- About 60% is cache reads: every call re-reads the whole context. The 5 longest sessions (400 to 1000 calls, up to 549K tokens of context) are about 38% of the total, and calls made at over 200K tokens of context about 29%.
- A session starts at about 41K tokens (system prompt, skills, connectors, `CLAUDE.md`, memory) that are re-read on every call.
- Tool output is small in comparison; the outliers were `cat` of several files (20 to 28K characters).
- About 30% of the output is thinking.

A second analysis of 110 sessions (Nov 9 to 19, 5052 calls, 88M weighted tokens) after the hooks below: calls over 200K tokens of context fell to 7% (longest context 315K), but the start context grew to 45K and, re-read on every call, is about 26% of the total. The 5 longest sessions are still 32%. 161 tool results of over 8K characters (1.9M characters) were unbounded `git show`, `git diff`, `gh issue view` and whole-file Reads of files of 500 lines. Thinking is probably about 60% of the output; its text is redacted in the transcript, so this is an estimate. Run the analysis again with the transcripts in `~/.claude/projects/` (`usage` of every `assistant` entry; ids repeat per content block, count each once).

## Reads that filled the context (Nov 24 to 26, 2026)

The symptom: sessions were summarized after about half as many calls. The mean growth of the context per call rose from 1.4K tokens (Nov 9 to 19) to 2.5K, and results of 8K characters or more from 3% to 10% of the tool calls (40% of the result text). The cause: dense files that a limit in lines lets through (a doc of 212 lines and 33K characters, read whole again and again), chains of `sed -n` and `grep`, and docs that only grew. Hence the limits in bytes, the cap of the Bash output and the limit of 12,000 characters for a doc (`scripts/checks/docs-check.ts`). The nudge at 200K never showed, as the summary came first. Check with `usage.ts`: the growth per call and the number of automatic compactions.

## What enforces it

All in `scripts/hooks/`, wired in `.claude/settings.json` (and `.hermes/config.yaml` for Hermes), tested in `hooks.integration.test.ts`:

- `guard-output.sh` (PreToolUse, Bash) blocks `cat` of several files, of a glob or of a file over 300 lines or 12,000 bytes, and a whole log, diff or issue (`gh run view --log`, `gh pr diff`, `git show`, `git diff`, `gh issue view`, `npm ci`, `npm install`) that is not piped through `tail`, `head`, `grep`, `wc`, `jq` or `sed -n`, redirected, or (for `git`) limited with `--stat`, `--name-only` or `--name-status`. `npx tsx scripts/checks/ci-failure.ts` prints only what failed.
- `guard-test-tier.sh` (PreToolUse, Edit and Write) blocks a new e2e spec or integration test file without its reason line, and an edit that removes it ([the reason line](unit-tests.md#the-reason-line)).
- `guard-read.sh` (PreToolUse, Read) blocks reading a whole text file of over 300 lines or 12,000 bytes; give `offset` and `limit`. `guard-output.sh` skips the body of a heredoc, not the rest of its command.
- `edit-nudge.sh` (PreToolUse, Bash) says once per session that a change to one file is cheaper with the Edit tool than with `sed -i` or a `python3 -` script, whose text stays in the context (about 200 such calls in the second analysis; it does not block, as Edit needs a Read first).
- `session-state.sh` (SessionStart) puts the branch, the commits ahead, the uncommitted files and the pull request into the context in one line, so the session does not spend its first calls on `git status` and `gh pr view`.
- `context-nudge.sh` (PostToolUse) says once at 120K and once at 160K tokens of context that the session should end. The count comes from the last `usage` of the transcript.
- `idle-warning.sh` (UserPromptSubmit) holds a message back once when the last call was 55 minutes ago or more and the context is 60K tokens or more. The one hour cache has expired by then: 16 such rewrites in Dec 9 to 16, 2026 were about 7% of the weighted tokens. It blocks, as a warning shown beside the answer comes after the cost. Sending the message again goes on; commands (`/clear`, `/handoff`) and task notifications pass. A fresh session starts at about 36K, hence the 60K. Claude Code only.
- `repeat-failure.sh` (PostToolUseFailure, Bash) says to stop after the same command fails 3 times in a row.

The `handoff` skill writes the 15 lines a new session needs. The skills that only the user starts (`open-pr`, `task-gaps`, `handoff`) have `disable-model-invocation: true`, so their descriptions are not in the context. `verify-change` and `verify-task` do not, as `open-pr` and `verify-change` call them.

`check-ci` and `verify-task` run as a subagent (`context: fork`), so logs, diffs and issue text stay out of the session. They see the arguments and `CLAUDE.md`, not the conversation, and edit nothing. `background: false` makes the caller wait for the report, as `verify-change` needs it. `open-pr`, `verify-change` and `handoff` stay in the session, which knows what was tried.

The `model` of a skill that is not forked switches the session for the turn when the skill is typed. Each model has its own cache, so the whole context is written again (weight 2, a read is 0.1). Nov 19 to 29, 2026: 22 switches from Sonnet to Haiku, as many as the runs of `handoff`, wrote 105K tokens each on average, about 4% of the weighted tokens (which do not count that Haiku is cheaper). So `handoff` names no model. To check, count `cache_creation_input_tokens` of the `assistant` entries whose `message.model` differs from the one before, without `isSidechain`.

## Settings and rules

- `env` in `.claude/settings.json`: `CLAUDE_CODE_SUBAGENT_MODEL=haiku` (the model of a subagent that names none, see [Subagents](#subagents)) and `CLAUDE_CODE_AUTO_COMPACT_WINDOW=220000` (a session that goes on is summarized automatically before the window is full, at 187K to 195K tokens, so the last nudge is at 160K; the summary loses detail, so end the session at the nudge when you can).
- `bashOutputMaxChars: 10000`: a longer output of Bash is saved to a file and Claude gets a preview. It bounds what the guards can not tell from a command (chains of `sed -n`, `grep`).
- `disableClaudeAiConnectors` and `skillOverrides` keep connectors and skills that this repository does not use out of the start context; a skill set to `user-invocable-only` still runs when typed. Plugin skills are not affected by `skillOverrides`.
- `.claude/rules/` (`tests`, `protocol`, `migrations`, `client`, `releases`) hold the rules that only matter in one area, with `paths` so that they load when a file of it is read; `CLAUDE.md` keeps one line with the links. This took `CLAUDE.md` from 11.4 to 8.4 KB, about 750 tokens on every call. A rule loads on a read, not on a new file, so the hooks stay the guard for what must not be missed (`version`, `release.yml`, migrations that shipped).

## Subagents

A subagent has its own context, so the files and logs it reads stay out of the main session, which gets only its report. It starts without the conversation, so the task has to say what it needs. The `session-state.sh` line points at the built-in `Explore` agent for wide searches (used 6 times in the 110 sessions of the second analysis). The project agents are in `.claude/agents/`:

- `log-reader` (`haiku`, no edit tools): the root cause of a long CI, test or build log.
- `code-writer` (`sonnet`): a fix or feature that is already described, with its tests, docs and checks; it commits only when the task says so.

`CLAUDE.md` and the `description` of each agent say to delegate without being asked. This guides Claude and does not force it: no hook starts an agent. `code-writer` has conditions, as it starts cold and reads the code again, which for a small edit costs more than making it:

- The plan is settled and the task can be written down (what, where, how to tell it works). A task that needs a design decision or the conversation stays in the session.
- It changes 3 or more files. This limit is a judgement, not a measurement: move it when the usage shows otherwise.
- One writer at a time in a checkout. The caller checks the report and `git diff --stat` and reads only what is in doubt, as reading it all again loses the saving.

The model is the first of: the one named in the call, `model` of the agent file, `CLAUDE_CODE_SUBAGENT_MODEL`, the model of the session ([sub-agents](https://code.claude.com/docs/en/sub-agents)). The variable does not change `Explore`: it ran on `claude-sonnet-5-5`, not `haiku`, in the 5 transcripts that were kept (Claude Code 2.1.314 to 2.1.332, Nov 2026). To check, read `agentType` of `~/.claude/projects/<project>/<session>/subagents/agent-*.meta.json` and `message.model` in the `.jsonl` next to it.

## Scripts and the skill

Deterministic scripts in `scripts/claude/` (unit tested next to them) give in one call what took several, each with a bounded output:

- `npx tsx scripts/claude/usage.ts [--since YYYY-MM-DD] [--top N]`: this analysis from the transcripts in `~/.claude/projects/` (cost per day, the share of cache reads, writes and output, of calls over 200K tokens and of the costliest sessions, the start context, the growth of the context per call, the compactions and the largest tool results with the command). Run it after a change to a guard to see what it did.
- `npx tsx scripts/claude/context.ts [issue]`: the branch, the pull request with the state of its checks, the issue it closes (title and the start of each section, at most 60 lines; the number comes from the argument, the pull request or the branch name) and the changed files against `origin/master`.
- `npx tsx scripts/claude/test-failure.ts [vitest arguments]`: `vitest run` with only the totals and, for each failed test, its name and the first 8 lines of its message. For one test file or project; `scripts/checks/verify.ts` stays for the whole chain.
- `npx tsx scripts/claude/handoff.ts <file> --next … --decisions … --unverified …`: used by the `handoff` skill (which only supplies three lines) to write the 15 lines with the facts from git and gh.

Not done: denying `export PATH=…` (the 24 of Nov 17 are the only ones after Nov 9, and a worktree outside the repository does not get the path of `session-node.sh`).

## What is left to the user

Plugins and synced skills (`anthropic-skills:*`) that this repository does not use add to the start context of every session: turn them off in `~/.claude/settings.json` and in the claude.ai settings. A lower effort level for routine edits cuts thinking.
