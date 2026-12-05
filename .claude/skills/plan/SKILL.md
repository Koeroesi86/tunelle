---
name: plan
description: Write the plan of a task of 3 or more steps to .hermes/plans/<branch>.md before editing, and keep it up to date. Trigger "plan", "/plan", or at the start of an issue.
allowed-tools: Read, Write, Edit, Bash
---

The plan file is put in front of the model on every turn by `scripts/hooks/plan-context.sh` (Hermes), so a compaction does not lose it. Claude Code: read it at the start of a session.

1. Name: `.hermes/plans/<branch with / as ->.md` (git-ignored). Read the issue (`gh issue view N`) and the files it names first; do not guess paths (`AGENTS.md`, "Where things are").
2. Write, in at most 40 lines: **Goal** (one sentence and the issue), **Steps** (`- [ ]` each, with the files and how to tell it works; the test tier for each test), **Decisions** (what is not in the code), **Not verified**.
3. The last step is always `verify-change`; the task is not done before it passes, and a failure is not "pre-existing" without `ci-compare.ts` or the same command on `master`.
4. After each step: tick it, add what you learned. When the plan changes, change the file first.
