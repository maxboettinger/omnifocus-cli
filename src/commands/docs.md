# Noridoc: commands

Path: @/src/commands

### Overview

The CLI layer: parse arguments, call the client, print the result, report errors. It imports from `@/src/core/` only, and nothing outside `@/src/program.ts` imports it.

### Core implementation

- One file per noun (`task.ts`, `project.ts`, `tag.ts`, `folder.ts`, `inbox.ts`, `bulk.ts`, `notification.ts`) exporting `register*Commands(parent, client)`. Each verb is declared inline with its `.alias()`. `notification.ts` mounts under `task`.
- Standalone commands `forecast` (`fc`), `review`, `stats`, `collect` and `completion` have their own files and attach to the root.
- Aliases are fixed single letters, not prefixes, so adding a verb never moves one. `task search` is `f`, `task tag` is `g`, `inbox process-many` has none.
- `registerTaskAdd` is mounted twice, as `task add` and `inbox add`.
- `action.ts`: `runAction(handler)` resolves the output format, passes `{ format, opts, emit }` to the handler and turns a thrown `CLIError` into `outputError()` plus its exit code. `ctx.emit(data, human, summary?)` prints JSON or calls the human renderer. Pass an outcome for commands without a footer. Renderers with counts print their own timed footer before any limit warning or exit.
- `options/` holds flags used by several verbs: `common.ts` (`--confirm`, `--limit`, list query flags), `refs.ts` (task and project references), `task-fields.ts` (dates and edit flags). A flag used by one verb stays in its noun file.

### Things to know

- Task references pass through `resolveTaskRef()`: `--id` wins, a known short id resolves, anything else is a name query. `task search --id` uses `resolveTaskId()` and calls `getTask`, so it also finds completed tasks.
- `task complete` is variadic and runs one `task.complete` call per reference. One reference prints a bare object. Several print an array of `{ ref, ok, ... }` and exit 1 if any failed.
- `task move` is `updateTask` with date fields only. With `--id`, a single positional is the date.
- `task show` asks for notifications. `task list` asks for them only in JSON mode.
- List commands with a default limit call `outputLimitNotice()`, which warns on stderr when the result fills it.
- `inbox process-many` checks the whole batch for `delete` before processing anything, and sets `confirm` from `--confirm` only.
- `completion.ts` generates bash, zsh and fish scripts from the live command tree, aliases included. Keep verb descriptions free of parentheses, colons and semicolons, which break the zsh entries.
