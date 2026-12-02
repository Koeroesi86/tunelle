#!/usr/bin/env bash
# Lowers the NVIDIA GPU power limit while a local agent (LM Studio) works, and puts the old limit back.
# usage: gpu-power.sh on|off|status
# GPU_POWER_LIMIT (whole watts) comes from the environment or from `.env` in the repository root; empty means no throttling.
set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
state="${XDG_STATE_HOME:-$HOME/.local/state}/tunelle-gpu-power"

if [ -z "${GPU_POWER_LIMIT+x}" ] && [ -f "$root/.env" ]; then
  GPU_POWER_LIMIT="$(sed -n 's/^GPU_POWER_LIMIT=//p' "$root/.env" | tail -n 1 | tr -d "\"' ")"
fi
limit="${GPU_POWER_LIMIT:-}"

# awk reads to the end: leaving early would SIGPIPE nvidia-smi and, with pipefail, stop the script
# newer drivers answer [N/A] to the power.limit query and list the limit under "GPU Ceiling Power Limit" of `-q -d POWER`
current() {
  local value
  value="$(nvidia-smi --query-gpu=power.limit --format=csv,noheader,nounits | head -n 1 | cut -d. -f1)"
  [[ "$value" =~ ^[1-9][0-9]*$ ]] || value="$(nvidia-smi -q -d POWER | awk '/Current Power Limit/ && $NF == "W" && !found { print $(NF-1); found = 1 }' | cut -d. -f1)"
  echo "$value"
}

# a laptop GPU often reports [N/A]: that is not a limit that can be saved or restored
readable() {
  [[ "$(current)" =~ ^[1-9][0-9]*$ ]] || { echo "nvidia-smi does not report a power limit ($(current)): this GPU probably does not support \`nvidia-smi -pl\`" >&2; exit 1; }
}

set_limit() {
  # sudo gets the terminal, so it can ask for a password
  sudo nvidia-smi -pl "$1" >/dev/null
}

command -v nvidia-smi >/dev/null || { echo "nvidia-smi not found" >&2; exit 1; }

case "${1:-status}" in
  on)
    [ -n "$limit" ] || { echo "GPU_POWER_LIMIT is empty, not throttling"; exit 0; }
    [[ "$limit" =~ ^[1-9][0-9]*$ ]] || { echo "GPU_POWER_LIMIT must be a whole number of watts" >&2; exit 1; }
    # keep the first saved value, so a second `on` does not store the throttled limit as the original
    readable
    [ -f "$state" ] || { mkdir -p "$(dirname "$state")"; current > "$state"; }
    set_limit "$limit"
    # nvidia-smi exits 0 with "not supported ... moving on" when the firmware locks the limit
    [ "$(current)" = "$limit" ] || { rm "$state"; echo "the limit is still $(current) W: this GPU does not accept \`nvidia-smi -pl\` (firmware lock)" >&2; exit 1; }
    echo "GPU power limit $(cat "$state") W -> $limit W, run \`gpu-power.sh off\` when the agent is done"
    ;;
  off)
    [ -f "$state" ] || { echo "nothing to restore"; exit 0; }
    [[ "$(cat "$state")" =~ ^[1-9][0-9]*$ ]] || { rm "$state"; echo "saved limit was not a number, dropped it" >&2; exit 1; }
    set_limit "$(cat "$state")"
    echo "GPU power limit back to $(cat "$state") W"
    rm "$state"
    ;;
  status)
    echo "power limit $(current) W, configured GPU_POWER_LIMIT=${limit:-unset}, original $( [ -f "$state" ] && cat "$state" || echo "not saved")"
    ;;
  *)
    echo "usage: gpu-power.sh on|off|status" >&2
    exit 2
    ;;
esac
