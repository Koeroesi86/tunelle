#!/usr/bin/env bash
# Runs a local agent client with the GPU power limit applied, and puts the old limit back when it exits, also after a crash or Ctrl-C.
# usage: local-agent.sh <command> [args...]    for a client that stays in the foreground (a CLI, or a desktop app started with its --wait flag)
# A client that detaches at once (most desktop launchers) ends this at once: use `gpu-power.sh on` and `off` by hand for it.
set -uo pipefail

[ $# -gt 0 ] || { echo "usage: local-agent.sh <command> [args...]" >&2; exit 2; }

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

"$here/gpu-power.sh" on || echo "local-agent: running without the power limit" >&2
trap '"$here/gpu-power.sh" off' EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

"$@"
