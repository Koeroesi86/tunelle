#!/usr/bin/env bash
# PreToolUse (Hermes terminal): adds the footer "Model used: <model>" to a git commit that has a message.
# Answers {"action":"modify"} for Hermes and OpenCode (AGENT_MODEL names the model there); see docs/development/plugin-development.md.
set -euo pipefail

command -v jq >/dev/null 2>&1 || exit 0

CMD="$(jq -r '.tool_input.command // empty' <<<"$(cat)")"
HOME_DIR="${HERMES_HOME:-$HOME/.hermes}"

# only a commit with its own message, and not when another command follows it or the footer is there
[[ "$CMD" =~ git[[:space:]]+commit ]] || exit 0
[[ "$CMD" =~ [[:space:]](-[a-zA-Z]*m|--message)([[:space:]=]|$) ]] || exit 0
[[ "$CMD" =~ (^|[[:space:]])(-F|--file)([[:space:]=]|$) ]] && exit 0
[[ "$CMD" == *"Model used:"* ]] && exit 0
[[ "$CMD" =~ (\&\&|\|\||;)[[:space:]]*[a-z] ]] && exit 0

MODEL="${AGENT_MODEL:-${HERMES_MODEL:-$(awk '/^model:/ {inside=1; next} inside && /^[^[:space:]#]/ {exit} inside && /^[[:space:]]+(default|model):/ {gsub(/^[^:]*:[[:space:]]*|["'\'']|[[:space:]]+$/, ""); print; exit}' "$HOME_DIR/config.yaml" 2>/dev/null || true)}}"
[ -n "$MODEL" ] || exit 0

jq -n --arg command "$CMD -m 'Model used: ${MODEL//\'/}'" '{action: "modify", args: {command: $command}}'
