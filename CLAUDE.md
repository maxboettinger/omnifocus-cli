# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Commands

Runtime is **Bun** (not Node). The CLI binary is `of`.

```bash
bun test                           # run all tests
bun test test/integration/         # integration tests only
bun test test/core/                # unit tests only
bun test test/core/parsers.test.ts # single test file
bun run check                      # Biome lint + format check (src/, test/, scripts/)
bun run format                     # Biome auto-format
bun run typecheck                  # tsc --noEmit (strict)
bun run build                      # compile standalone binary → ./of
bun run dev -- task list --json    # run the CLI in dev mode
bun run verify                     # check, typecheck and test (what CI runs)
bun run bench                      # benchmarks; --live adds read-only OmniFocus timings, --update writes the baseline
bun run test:live --confirm        # smoke test that writes to the real OmniFocus app
```

Run `bun run verify` before finishing work. Run `test:live` only when asked: it writes to the real database.

## Releasing

1. Bump `version` in package.json and add a `## [X.Y.Z] - YYYY-MM-DD` section to CHANGELOG.md (Keep a Changelog format; move `Unreleased` entries down and update the compare links at the bottom).
2. Commit, then `git tag -a vX.Y.Z -m "vX.Y.Z"` and `git push origin main --follow-tags`.

`.github/workflows/release.yml` does the rest on the tag push, in three jobs so one channel failing never blocks the others: `release` refuses a tag that does not match package.json, runs check/typecheck/test, builds both Mac binaries with `scripts/build-release.sh` (`dist/of-darwin-{arm64,x64}.tar.gz` + `checksums.txt`), and creates the GitHub release with notes from `scripts/release-notes.sh` (the CHANGELOG section, install snippet, checksums). `npm` publishes through npm trusted publishing (OIDC `id-token`, no token secret). `homebrew` regenerates `Formula/omnifocus-cli.rb` in `maxboettinger/homebrew-tap` with `scripts/homebrew-formula.sh <version> checksums.txt` and pushes it; this needs the `HOMEBREW_TAP_TOKEN` repository secret (a fine-grained PAT with contents: read/write on the tap) and is skipped with a warning when unset. Never hand-edit the formula in the tap; change the script (it is `brew audit --strict` clean: `Hardware::CPU.arm?` conditional urls, no explicit `version`, completions via `generate_completions_from_executable`).

## Architecture

A macOS-only CLI that manages OmniFocus through Apple Events. TypeScript never talks to OmniFocus directly: everything goes through one `osascript` invocation.

```
src/commands/*      CLI layer (Commander), one file per noun
src/core/client.ts  OmniFocusClient, one method per bridge op
src/core/bridge.ts  spawns osascript
src/jxa/bridge.js   single JXA script  ->  OmniFocus.app
```

Each layer describes itself in its `docs.md`: [src/commands](src/commands/docs.md), [src/core](src/core/docs.md), [src/core/ui](src/core/ui/docs.md), [src/jxa](src/jxa/docs.md), [test](test/docs.md). Keep them current when you change a layer, and state each fact in one place. The `of` agent skill lives outside this repo (`~/.agents/skills/omnifocus-cli/`).

### Adding a command that needs new OmniFocus data

Touch all three layers, in this order:

1. Register a handler in `src/jxa/bridge.js` under `ops["domain.action"]`.
2. Add a method to `OmniFocusClient` (`src/core/types.ts`) and implement it in `client.ts` with `call("domain.action", params)`.
3. Add the verb to the noun file `src/commands/<noun>.ts`.

## Conventions and gotchas

- `src/jxa/bridge.js` is pre-ES6: `var`, `function`, `for` loops only. It is outside Biome and TypeScript. Script strings handed to `evaluateJavascript` run inside OmniFocus and may use newer syntax.
- The CLI surface (names, aliases, flags, help text, output, exit codes) is pinned by `test/integration/surface.test.ts`. Change the snapshot only for an intended surface change.
- `--json` is a root option. Never declare it on a verb.
- Every verb wraps its handler in `runAction()` and prints single results with `ctx.emit(data, human)`.
- Pass `CLIError` objects to `outputError`, not formatted strings, so candidates stay structured.
- The JSON interface carries no UI chrome. Import UI libraries lazily inside the code that draws.
- Destructive verbs require `--confirm`, checked with `requireConfirm`.
- Stdin verbs read through `readJsonArray()` so they fail fast on a terminal.
- Short ids exist in human mode only. JSON output carries OmniFocus ids.
- Use `parseIntOption()` for integer options, never `parseInt`.
- Tests use `withEnv` and `withStreamTTY` from `test/helpers/env.ts` and never touch OmniFocus or the real short-id cache.
- Biome formatting: tabs, double quotes, semicolons, 100 columns.
