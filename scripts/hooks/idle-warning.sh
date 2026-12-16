#!/usr/bin/env bash
# UserPromptSubmit: holds a prompt back once when the cache of a large session has expired, so that it can be cleared first.
# See docs/development/claude-usage.md.
set -euo pipefail

command -v jq >/dev/null 2>&1 || exit 0

INPUT="$(cat)"
TRANSCRIPT="$(jq -r '.transcript_path // empty' <<<"$INPUT")"
SESSION="$(jq -r '.session_id // empty' <<<"$INPUT")"
[ -f "$TRANSCRIPT" ] && [ -n "$SESSION" ] || exit 0

# A command (/handoff, /clear) is the way out, and a finished background task is not the user returning.
jq -e '.prompt // "" | startswith("/") or startswith("<task-notification")' >/dev/null <<<"$INPUT" && exit 0

LAST="$(tail -n 200 "$TRANSCRIPT" | jq -rs '[.[] | select(.type == "assistant" and .message.usage and .isSidechain != true)] | last // empty
  | [(.timestamp | sub("\\.[0-9]+"; "") | fromdate), (.message.usage | (.input_tokens // 0) + (.cache_creation_input_tokens // 0) + (.cache_read_input_tokens // 0))] | @tsv' 2>/dev/null || true)"
[ -n "$LAST" ] || exit 0
read -r AT CONTEXT <<<"$LAST"
IDLE=$((($(date +%s) - AT) / 60))
[ "$IDLE" -ge 55 ] && [ "$CONTEXT" -ge 60000 ] || exit 0

STATE="${TMPDIR:-/tmp}/tunelle-claude-context"
mkdir -p "$STATE"
[ ! -e "$STATE/$SESSION-idle-$AT" ] || exit 0
touch "$STATE/$SESSION-idle-$AT"
jq -n --arg reason "Idle for $IDLE minutes: the cache has expired, and this message would write all $((CONTEXT / 1000))K tokens of context again. Run /clear to start fresh (/handoff first keeps the thread, but writes the context once itself), or send the message again to go on here." \
  '{decision: "block", reason: $reason}'
