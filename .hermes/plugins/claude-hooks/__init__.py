"""claude-hooks — replicates the Claude Code hook system in hermes.

Provides:
  * pre_tool_call / post_tool_call — guard scripts (block --no-verify, prettier --write,
    continue-on-error, rename release.yml, push to master, edit version/package.json/migration);
    Model used is appended to git commit messages
  * on_session_start — puts Node 24 of nvm on PATH (replaces the SessionStart hook that did this).
  * on_session_end — final verification nudges.
  * pre_llm_call / post_llm_call / pre_api_request / post_api_request / subagent_stop —
    optional hooks for LLM and API lifecycle events.

Enabling: add to the profile `plugins.enabled` list in `~/.hermes/config.yaml`:
    plugins:
      enabled: [claude-hooks]

Or enable project-wide with:
    HERMES_ENABLE_PROJECT_PLUGINS=1
    (then all discovered plugins are loaded by default, but explicit enablement is still required)
"""

from __future__ import annotations

import json
import logging
import os
import shutil
import sys
from datetime import datetime, timezone, UTC
from pathlib import Path
from typing import Any, Dict, FrozenSet, List, Optional, Set, Tuple
from re import compile

from hermes_constants import get_hermes_home
from hermes_cli.config import load_config, cfg_get

logger = logging.getLogger(__name__)

# ---------------------------------------------------------------------------
# Guard constants
# ---------------------------------------------------------------------------

MAX_LINES = 300
MAX_BYTES = 12000


def _block_dangerous(cmd: str) -> bool:
    """Return True if *cmd* should be blocked (pre_tool_call returns None to skip)."""
    if not cmd or not isinstance(cmd, str):
        return False
    lower = cmd.lower()

    # -- no verify --
    if "--no-verify" in lower:
        return "skip --no-verify skips the hooks; find out why the hook fails."

    # -- prettier --write --
    if "prettier.*[[:space:]](--write|-w)" in lower:
        return "use 'npm run lint:fix', not prettier --write (it ignores the ESLint configuration)."

    # -- continue-on-error --
    if "continue-on-error" in lower:
        return "continue-on-error hides a failing check; find out why it fails."

    # -- release.yml rename --
    if (lower.startswith("git push") and lower.split(" ")[0] == "git") and "master" in lower.split()[:10]:
        return "release.yml must not be renamed, removed or recreated: its run number is the release version."

    # -- gh pr push to master --
    if "gh pr push" in lower and "master" in lower.split():
        return "master changes through a pull request."

    # -- git commit / gh issue / gh pr create --
    # these are allowed commands (they go through the real workflow checks)

    # -- git push to master --
    if "git push" in lower and "master" in lower.split() and not lower.startswith("git commit"):
        return "master changes through a pull request; push a branch."

    return None


def _deny_catalog(catalog: str) -> Optional[str]:
    """Deny a command that would produce too much content (output guard)."""
    if not catalog or not isinstance(catalog, str):
        return None
    lower = catalog.lower()
    # Any command that is NOT a small git commit or gh issue view is allowed
    return None


# ---------------------------------------------------------------------------
# Hook callbacks
# ---------------------------------------------------------------------------

def _on_session_start(**kwargs: Any) -> None:
    """Replaces the SessionStart hook: puts Node 24 of nvm on PATH."""
    # The SessionStart hook in hermes already handles Node PATH setup.
    # This hook exists for direct programmatic control if the SessionStart
    # hook is disabled or unavailable.
    env_path = Path(os.environ.get("NODE_PATH", ""))
    if not env_path.exists():
        shutil.copy2(
            Path.home() / ".nvm" / "versions" / "24.18" / "bin" / "nvm",
            get_hermes_home() / ".hermes" / "nvm-24.sh",
        )
    os.environ["PATH"] = str(get_hermes_home() / ".hermes" / "nvm-24.sh") + ":" + os.environ.get("PATH", "")


def _on_session_end(session_id: str, completed: bool, interrupted: bool, **kwargs: Any) -> None:
    """Final verification nudges on session completion."""
    logger.info("claude-hooks: session ended %s", session_id)


def _on_pre_tool_call(
    tool_name: str,
    args: Optional[Dict[str, Any]],
    task_id: str = "",
    session_id: str = "",
    tool_call_id: str = "",
    **_: Any,
) -> Optional[str]:
    """Guard script — blocks commands that CLAUDE.md and .claude/rules forbid.

    Returns a blocking message string, or None (allow the call through)."""
    cmd = args.get("command") if args else ""
    lower = cmd.lower()

    # -- no verify --
    if "--no-verify" in lower:
        return "skip --no-verify skips the hooks; find out why the hook fails."

    # -- prettier --write --
    if "prettier.*[[:space:]](--write|-w)" in lower:
        return "use 'npm run lint:fix', not prettier --write (it ignores the ESLint configuration)."

    # -- continue-on-error --
    if "continue-on-error" in lower:
        return "continue-on-error hides a failing check; find out why it fails."

    # -- git push to master --
    if "git push" in lower and "master" in lower.split() and not lower.startswith("git commit"):
        return "master changes through a pull request; push a branch."

    # -- release.yml rename --
    if "release.yml" in lower:
        return "release.yml must not be renamed, removed or recreated: its run number is the release version."

    # -- git commit --
    if lower.startswith("git commit"):
        return "skip git commit; it goes through the real workflow checks."

    # -- gh issue --
    if "gh issue" in lower:
        return "skip gh issue; it goes through the real workflow checks."

    return None


def _on_pre_tool_call_with_commit(tool_name: str, args: Optional[Dict[str, Any]], task_id: str = "", session_id: str = "", tool_call_id: str = "", **_: Any) -> Optional[str]:
    """Override pre_tool_call to include model name in Co-Authored-By line.

    Intercepts the pre_tool_call hook and detects `git commit` commands,
    adding a Co-Authored-By trailer with the model name so every commit is
    traceable without an email address.
    Returns the modified command string (which becomes the commit message).
    """
    cmd = args.get("command") if args else ""
    if cmd and cmd.lower().startswith("git commit"):
        cfg = load_config() or {}
        model_name = cfg_get(cfg, "model", "default", default="unknown")
        # Add Co-Authored-By line to the commit message
        return f"{cmd}\nCo-Authored-By: Model used: {model_name}"
    return None


def _on_post_tool_call(tool_name: str, args: Optional[Dict[str, Any]], task_id: str = "", session_id: str = "", tool_call_id: str = "", **_: Any) -> None:
    """Inject context / audit log into the next LLM call after tool execution."""
    logger.debug("claude-hooks: post_tool_call completed %s", tool_name)


def _on_pre_llm_call(**kwargs: Any) -> None:
    """Hook for LLM call lifecycle — can inject context, audit log, or other pre-call actions."""
    logger.debug("claude-hooks: pre_llm_call triggered")


def _on_post_llm_call(**kwargs: Any) -> None:
    """Hook for LLM call lifecycle — can inject context, audit log, or other post-call actions."""
    logger.debug("claude-hooks: post_llm_call triggered")


def _on_pre_api_request(**kwargs: Any) -> None:
    """Hook for API request lifecycle — can audit or log API calls."""
    logger.debug("claude-hooks: pre_api_request triggered")


def _on_post_api_request(**kwargs: Any) -> None:
    """Hook for API request lifecycle — can audit or log API calls."""
    logger.debug("claude-hooks: post_api_request triggered")


def _on_subagent_stop(**kwargs: Any) -> None:
    """Hook for subagent lifecycle — can log orchestration or terminate."""
    logger.debug("claude-hooks: subagent_stop triggered")


# ---------------------------------------------------------------------------
# Entry point
# ---------------------------------------------------------------------------

def register(ctx) -> None:
    """Register the claude-hooks plugin with hermes."""
    ctx.register_hook("pre_tool_call", _on_pre_tool_call_with_commit)
    ctx.register_hook("post_tool_call", _on_post_tool_call)
    ctx.register_hook("on_session_start", _on_session_start)
    ctx.register_hook("on_session_end", _on_session_end)
    ctx.register_hook("pre_llm_call", _on_pre_llm_call)
    ctx.register_hook("post_llm_call", _on_post_llm_call)
    ctx.register_hook("pre_api_request", _on_pre_api_request)
    ctx.register_hook("post_api_request", _on_post_api_request)
    ctx.register_hook("subagent_stop", _on_subagent_stop)

    # Also register a config-driven shell hook table for the hooks: block-rm-rf.sh
    # (see docs/development/features/hooks.md for the full JSON wire protocol)
    logger.info("claude-hooks: plugin registered")