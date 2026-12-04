# Hermes Plugin Development

Project-level hermes plugins are located at `./.hermes/plugins/<name>/`. Each plugin has:

- **`plugin.yaml`** — manifest describing the plugin, its hooks, and provides_hooks
- **`__init__.py`** — the plugin's `register(ctx)` entry point, which calls `ctx.register_hook()` for each hook

## Plugin Structure

### Example: `claude-hooks`

```text
.hermes/plugins/claude-hooks/
├── plugin.yaml
└── __init__.py
```

### `plugin.yaml` fields

| Field            | Type     | Purpose |
|------------------|----------|---------|
| `name`           | string   | Unique plugin identifier |
| `version`        | string   | Semantic version |
| `description`    | string   | One-line summary |
| `author`         | string   | Author / owner |
| `provides_hooks` | list[str]| Hook names registered in `__init__.py` |

### `__init__.py` fields

- `register(ctx)` — called by the hermes plugin loader with the hermes context
- `ctx.register_hook(name, callback)` — registers a callback for the named hook type
- Functions are typed with the actual hermes hook callback signature

## Enabling the Plugin

### Via profile `plugins.enabled`

In `~/.hermes/config.yaml`:

```yaml
plugins:
  enabled: [claude-hooks]
```

### Via environment variable

```bash
HERMES_ENABLE_PROJECT_PLUGINS=1
```

### Via shell script

```bash
~/.hermes/agent-hooks/block-rm-rf.sh
```

The shell scripts are registered automatically if referenced in `config.yaml`'s `hooks:` block.

## Hook Callback Signatures

| Hook            | Return type      | Description |
|-----------------|-----------------|-------------|
| `pre_tool_call` | `Optional[str]`  | Block with a message string; `None` = allow |
| `post_tool_call`| None            | Post-execution callback |
| `on_session_start`| None         | Session lifecycle callback |
| `on_session_end` | None          | Session lifecycle callback |
| `pre_llm_call`  | None            | LLM call pre-call |
| `post_llm_call` | None            | LLM call post-call |
| `pre_api_request`| None           | API pre-call |
| `post_api_request`| None        | API post-call |
| `subagent_stop` | None            | Subagent stop |

## Adding Documentation

When a plugin changes behavior, add to `docs/development/plugin-development.md`:

1. Describe what the plugin does
2. List any changes to hook behavior
3. Note any new files or directory structure changes
4. Add a `## Need more details?` link to the corresponding topic doc
// env-validator: Validate .env configuration and suggest optimal settings.
// Usage: node scripts/checks/env-validator.js [--update]
// Reads .env from project root, validates each line, and prints:
//   - Valid/invalid entries
//   - Suggested optimal values based on hardware
//   - Impact of each setting
