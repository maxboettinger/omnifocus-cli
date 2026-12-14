# Noridoc: test

Path: @/test

### Overview

`bun test` runs without OmniFocus, Apple Events or a network. `bunfig.toml` preloads `preload.ts`, which points the short-id cache at a temp directory.

### Layout

- `core/`: unit tests for `@/src/core`, including the transport against `fixtures/bridge-stub.ts`.
- `commands/options/`: `requireConfirm` only.
- `integration/`: argv through the real `buildProgram()` against a mock client. `surface.test.ts` pins help text, output and exit codes in a snapshot. `elapsed.test.ts` runs `src/index.ts` in a pseudo-terminal.
- `jxa/`: op handlers of the real `bridge.js`. `jxa/pins.test.ts` and `integration/completion-output.test.ts` are pins: snapshots of current output.
- `regression/`: tests for `scripts/bench.ts`, run on a copy with a stub CLI.

### Core implementation

- `helpers/run.ts`: `runCommand(argv, client?)` and `runCommandWithStdin()` capture stdout, stderr and the exit code.
- `helpers/env.ts`: `withEnv`, `withStreamTTY` and `asTerminal` restore process state. `useTempShortIdCache()` gives each test its own short-id cache.
- `fixtures/mock-client.ts` and `mock-responses.ts`: a complete mock `OmniFocusClient` and its data.
- `jxa/bridge-harness.ts`: evaluates the script with a stubbed `Application`. `runBridge(doc, op, params)` runs one op, and it fakes Omni Automation (`Task` and `Project`) and batch getters. It also holds the shared fixture builders, such as `jxaTask()` and `makeProject()`.

### Things to know

- Batch-read fixtures make per-task reads return wrong values or count them, so a return to per-task loops fails.
- `integration/program.test.ts` guards the no-chrome contract for JSON output. Extend it when you add UI.
- `bun test` cannot show that the bridge works in OmniFocus. `scripts/live-smoke.ts` does.
