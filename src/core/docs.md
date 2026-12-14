# Noridoc: core

Path: @/src/core

### Overview

Domain types, the client, the bridge transport, errors and rendering. `@/src/commands` depends on it; it depends only on `@/src/jxa/bridge.js`.

### Core implementation

- `types.ts`: entities, option types, the bridge protocol and `OmniFocusClient`, the interface tests mock.
- `client.ts`: every method is `call(op, params)`. Timeouts are 30s, 60s for forecast, review and stats, and 120s for `bulk.*`. `unwrapBridgeResponse()` turns `{ ok: false }` into `BridgeError`.
- `bridge.ts`: `executeBridge()` runs `osascript -l JavaScript -e <script> <json>`. The script is embedded by a text import so the compiled binary carries it. Commands over 128KB go through stdin with the argument `@stdin`. Timeout, empty, stderr-only and malformed output raise `JXAExecutionError`. `OF_BRIDGE_BIN` replaces the binary in tests and lifts the macOS-only check.
- `errors.ts`: `CLIError` carries the exit code. `BridgeError` adds `candidates`. `JXAExecutionError` and `ConfirmationRequiredError` cover process failures and a missing `--confirm`. `matchKnownBridgeFailure()` rewrites the Automation permission error (-1743) and a missing OmniFocus into instructions.
- `output.ts`: `resolveFormat()` is `json` with `--json` or piped stdout, else `human`. It renders tasks, projects, tags, folders and batch results. `outputFooter()` combines an existing count or empty result with the time when interactive and keeps the original text otherwise. On piped stderr, errors and warnings are one JSON object per line.
- `short-ids.ts`: a persistent `OmniFocus id -> number` cache at `$OF_SHORT_ID_CACHE` or `~/.cache/omnifocus-cli/short-ids.json` (`$XDG_CACHE_HOME` respected). Numbers are never reused, the oldest are pruned past 10,000, and file errors never fail a command. Tests redirect the cache only through `$OF_SHORT_ID_CACHE`.
- `parsers.ts`: integer, repeatable and duration option parsers. `0s` is a valid duration.
- `stdin.ts`: `readJsonArray()` rejects a terminal stdin, non-arrays, empty arrays and invalid items before any client call.

### Things to know

- A status other than active gets a glyph (`✓` completed, `⊘` dropped, `‖` blocked, `→` deferred), so it survives `NO_COLOR`. Own flags win over `effectivelyCompleted` and `effectivelyDropped`, which reveal tasks inside a finished container.
- Short ids appear only in human output, including "Did you mean" candidates. JSON keeps OmniFocus ids.
- `outputMoved()` prints the dates OmniFocus stored, not the typed input.
