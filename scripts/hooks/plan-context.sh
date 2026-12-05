#!/usr/bin/env bash
# pre_llm_call (Hermes): puts the plan file of the branch in front of the model on every turn, and the branch state once per session,
# so a compaction can not make it lose its place. See docs/development/plugin-development.md.
set -euo pipefail

command -v jq >/dev/null 2>&1 && command -v git >/dev/null 2>&1 || exit 0

INPUT="$(cat)"
DIR="$(jq -r '.cwd // empty' <<<"$INPUT")"
SESSION="$(jq -r '.session_id // empty' <<<"$INPUT")"
cd "${DIR:-$PWD}" 2>/dev/null || exit 0
ROOT="$(git rev-parse --show-toplevel 2>/dev/null)" || exit 0
BRANCH="$(git branch --show-current 2>/dev/null || true)"
[ -n "$BRANCH" ] || exit 0

TEXT=""
STATE="${TMPDIR:-/tmp}/tunelle-hermes-plan-context"
if [ -n "$SESSION" ] && [ ! -e "$STATE/$SESSION" ]; then
  mkdir -p "$STATE"
  touch "$STATE/$SESSION"
  LIMIT=()
  command -v timeout >/dev/null 2>&1 && LIMIT=(timeout 5)
  PR="none"
  command -v gh >/dev/null 2>&1 && PR="$(${LIMIT[@]+"${LIMIT[@]}"} gh pr view --json number,state -q '"#\(.number) \(.state)"' 2>/dev/null || echo none)"
  TEXT="Branch $BRANCH, $(git rev-list --count origin/master..HEAD 2>/dev/null || echo '?') commits ahead of origin/master, $(git status --short | wc -l | tr -d ' ') uncommitted files, pull request: $PR. Say this branch and commit when you report on CI."
fi

PLAN="$ROOT/.hermes/plans/${BRANCH//\//-}.md"
if [ -f "$PLAN" ]; then
  TEXT="${TEXT:+$TEXT

}Plan of this branch ($PLAN; tick a step when it is done, add what you learn):
$(head -c 4000 "$PLAN")"
elif [ -n "$TEXT" ]; then
  TEXT="$TEXT No plan file: for a task of 3 or more steps use the plan skill to write .hermes/plans/${BRANCH//\//-}.md before editing."
fi

[ -n "$TEXT" ] || exit 0
jq -n --arg text "$TEXT" '{context: $text}'
