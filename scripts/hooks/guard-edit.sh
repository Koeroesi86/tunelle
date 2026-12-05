#!/usr/bin/env bash
# PreToolUse (Edit, Write): blocks edits that CLAUDE.md forbids, with the way to do it instead.
# Exit 2 sends the message on stderr to Claude.
set -euo pipefail

command -v jq >/dev/null 2>&1 || exit 0

INPUT="$(cat)"
FILE="$(jq -r --arg pwd "$PWD" '(.tool_input.file_path // .tool_input.path // empty) as $f | if ($f | startswith("/")) or $f == "" then $f else (.cwd // $pwd) + "/" + $f end' <<<"$INPUT")"
PROJECT="${CLAUDE_PROJECT_DIR:-$PWD}"
# a symlinked folder (/var to /private/var on macOS) must not make the same file look like another
PROJECT="$(cd "$PROJECT" 2>/dev/null && pwd -P || echo "$PROJECT")"
[ ! -d "$(dirname "$FILE")" ] || FILE="$(cd "$(dirname "$FILE")" && pwd -P)/$(basename "$FILE")"

deny() {
  echo "guard-edit: blocked: $1" >&2
  exit 2
}

[ "$(jq -r '(.tool_input.old_string // "") as $o | if $o != "" and $o == (.tool_input.new_string // "") then "same" else "" end' <<<"$INPUT")" != "same" ] || deny "old_string and new_string are the same, so nothing changes: read the file again and say what should be different."

case "$FILE" in
  "$PROJECT"/package.json)
    # edits that touch the "version" line; the release workflow stamps it
    jq -e '[.tool_input.old_string, .tool_input.new_string] | map(. // "") | any(test("\"version\"[[:space:]]*:"))' <<<"$INPUT" >/dev/null \
      && deny "never edit version in package.json; scripts/release/version.js stamps it in the release workflow."
    CURRENT="$(jq -r '.version' "$FILE")"
    NEW="$(jq -r '.tool_input.content // empty' <<<"$INPUT" | jq -r '.version // empty' 2>/dev/null || true)"
    [ -z "$NEW" ] || [ "$NEW" = "$CURRENT" ] || deny "never edit version in package.json; scripts/release/version.js stamps it in the release workflow."
    ;;
  "$PROJECT"/migrations/*.sql)
    if jq -e --arg name "$(basename "$FILE")" 'has($name)' "$PROJECT/electron/database/migrations-checksums.json" >/dev/null 2>&1; then
      deny "$(basename "$FILE") has shipped; add a new migration with the next number instead (and its line in electron/database/migrations-checksums.json)."
    fi
    ;;
esac

exit 0
