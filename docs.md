# Noridoc: omnifocus-cli

Path: @/

### Overview

`omnifocus-cli` (binary `of`) manages OmniFocus from the terminal. It runs on Bun with Commander and reaches OmniFocus.app through one JXA script.

### How it fits together

```
src/commands  ->  src/core/client.ts  ->  src/core/bridge.ts  ->  src/jxa/bridge.js  ->  OmniFocus.app
```

- `src/index.ts` builds the real client, wraps it in `withProgress()`, calls `buildProgram()` and handles top-level errors.
- `src/program.ts` exports `buildProgram(client, elapsedMs?)`. It assembles every command without reading argv, so tests build the real program against a mock client. The version comes from `package.json`.
- The layers are described in `@/src/commands/docs.md`, `@/src/core/docs.md`, `@/src/core/ui/docs.md`, `@/src/jxa/docs.md` and `@/test/docs.md`.

### Scripts

- `scripts/bench.ts` (`bun run bench`) times startup, the compiled binary, the bridge source size, a stubbed round trip and the test suite. It fails when a ratio budget against `scripts/bench-baseline.json` is exceeded. `--live` adds read-only OmniFocus commands and `--update` rewrites the baseline.
- `scripts/live-smoke.ts` (`bun run test:live --confirm`) exercises writes against the real app inside a temporary `of-selftest-*` project that it deletes afterwards.

### Release and distribution

- Users get the source package (`bin` runs `src/index.ts` under Bun) or standalone binaries for both Mac architectures, also served by the Homebrew tap `maxboettinger/homebrew-tap`.
- A `v*` tag runs `@/.github/workflows/release.yml`. The steps are in `@/CLAUDE.md`. The workflow is the only writer of the Homebrew formula.
