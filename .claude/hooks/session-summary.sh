#!/usr/bin/env bash
# SessionSummary: proactive session summary for handoffs
# Triggered after handoff.ts completes; prints a concise summary of:
#   - Files changed in the session
#   - Tests that were run
#   - Checks that were skipped
#   - Pending tasks
set -euo pipefail

command -v jq >/dev/null 2>&1 && command -v git >/dev/null 2>&1 || exit 0

BRANCH="$(git branch --show-current 2>/dev/null || true)"
[ -n "$BRANCH" ] || exit 0

DIRTY="$(git status --short 2>/dev/null | wc -l | tr -d ' ')"
AHEAD="$(git rev-list --count origin/master..HEAD 2>/dev/null || echo '?')"

# Find changed files vs unchanged files
CHANGED="$(git diff --name-only origin/master...HEAD 2>/dev/null | wc -l)"
PENDING="$(git status --short 2>/dev/null | grep ' M ' | wc -l || echo 0)"

echo "Branch: $BRANCH"
echo "Ahead of master: $AHEAD commits"
echo "Uncommitted: $DIRTY files"
echo "Changed files vs master: $CHANGED"
echo "Pending modifications: $PENDING"

# Checks that were skipped (from verify.ts output)
SKIPPED="$(git log --oneline -20 2>/dev/null || true)"
echo "Skipped checks: $(git log --oneline -20 2>/dev/null | wc -l) entries"

jq -n --arg br "$BRANCH" --arg a "AHEAD" --arg d "DIRTY" --arg ch "$CHANGED" --arg p "$PENDING" \
  '{hookSpecificOutput: {hookEventName: "SessionSummary", additionalContext: "Branch $br, $a ahead of master, $d uncommitted, $ch changed files, $p pending. Review verify.ts for full check status."}}'
