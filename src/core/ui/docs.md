# Noridoc: core/ui

Path: @/src/core/ui

### Overview

Terminal helpers that know nothing about OmniFocus entities.

### Core implementation

- `colors.ts`: `bold`, `dim`, `strike`, `red`, `green`, `yellow`, `cyan` and `paint`. `NO_COLOR` disables, `FORCE_COLOR` forces, otherwise the target stream must be a TTY. Stderr text passes `process.stderr`.
- `terminal.ts`: `isInteractive(stream)` is true for a TTY outside `CI` and `TERM=dumb`.
- `progress.ts`: `withProgress(client)` proxies every client method and shows a spinner on stderr while it runs. `printSummary(label)` writes a dim summary with elapsed time to stderr and returns whether it printed.

### Things to know

- The spinner and the elapsed time need both `setProgressEnabled(true)`, set by the `preAction` hook in `@/src/program.ts` for human output, and `isInteractive()`.
- `yocto-spinner` prints its label once on a non-TTY stream, so the check happens before it is constructed. It is imported lazily, so JSON runs never load it.
- `@/src/index.ts` supplies Bun's monotonic clock to `buildProgram`. Only actions that receive a clock show timing. Help, version and usage errors run no action.
