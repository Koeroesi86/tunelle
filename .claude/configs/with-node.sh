#!/bin/sh
# runs a command with node on the PATH: a desktop client (Bionic, LM Studio) does not load the shell profile, so nvm, fnm and volta are not set up
# usage: with-node.sh npx tsx scripts/checks/verify.ts
[ $# -gt 0 ] || { echo "usage: with-node.sh <command> [args]" >&2; exit 2; }

newest() { ls -d "$@" 2>/dev/null | sort -V | tail -n 1; }

# Node 24 of nvm first (what CI and CLAUDE.md use), then any nvm version, fnm, volta
node_bin="$(newest "$HOME"/.nvm/versions/node/v24.*/bin)"
[ -n "$node_bin" ] || node_bin="$(newest "$HOME"/.nvm/versions/node/v*/bin)"
[ -n "$node_bin" ] || node_bin="$(newest "$HOME"/.local/share/fnm/node-versions/v*/installation/bin)"
[ -n "$node_bin" ] || node_bin="$(newest "$HOME"/.volta/bin)"
[ -z "$node_bin" ] || PATH="$node_bin:$PATH"
export PATH

command -v node >/dev/null || { echo "no node found: looked in nvm, fnm, volta and the PATH" >&2; exit 127; }
exec "$@"
