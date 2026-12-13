# Noridoc: jxa

Path: @/src/jxa

### Overview

`bridge.js` is the only code that touches OmniFocus. `osascript` runs it once per command: `{ op, params }` in, `{ ok: true, data }` or `{ ok: false, error, candidates? }` out. It is synchronous pre-ES6 JXA with no imports.

### Core implementation

- `run(args)` reads the command from argv, or from stdin for `@stdin`, and dispatches to `ops["domain.action"]`.
- Task records are formatted inside OmniFocus: `formatTasks(of, ids, jxa)` runs one `evaluateJavascript` call for all ids (`FORMAT_TASKS_SCRIPT`). Handlers pick ids with JXA batch reads first. `note` and `blocked` come from JXA, because the in-app values differ.
- `formatProjects(of, ids, jxa)` formats projects in one in-app call (`FORMAT_PROJECTS_SCRIPT`), for `project list --full` and the single-project ops. `note` and `status` come from JXA, and `parentFolder` is always `null`, because JXA never returned it.
- Project task counts come from one nested JXA batch read, `spec.flattenedTasks.completed()`. `project list --count` and `--active-only` run no in-app script.
- `review` and `collect` read completion dates first and the other fields only if a date matches. Under 120 matches, one lean in-app script (`COMPLETED_SCRIPT`) formats the tasks. From 120 matches they use batch reads, with that script as the fallback when a batch read fails. The threshold (`COMPLETED_BATCH_MIN`) comes from a measured break-even of 120 to 135 matches. `review` takes its project progress from batch reads and runs no in-app project script.
- `applyTaskProps()` applies dates, flags, estimate, tags and repetition for create, update, bulk and inbox processing. Tag failures become warnings in the change list.
- `createTaskRecord()` backs `task.create` and `bulk.create`. `project` and `parent`/`parentId` are exclusive.
- `resolveDate()` parses `YYYY-MM-DD` and `YYYY-MM-DDTHH:mm` locally. Other text goes to OmniFocus's `Formatter.Date`, and a result at midnight without an explicit time gets the app's default time for that field. `setDateProp()` reads each date back and throws if OmniFocus did not store it.
- Notifications run through Omni Automation (`Task.Notification`), because Apple Event tasks do not expose them.

### Things to know

- Read properties in batches (`doc.flattenedTasks.completed()`, `project.flattenedTasks.dueDate()`). One Apple Event per task times out on large databases.
- `task.search` matches in JavaScript, because a broad `whose(_contains)` times out. Task lookup by name still uses `whose()`.
- Lookup is by id, then exact name, then substring. Several matches return an error with candidates, never a guess. Tags and projects are never created implicitly.
- `limit` caps returned results, not the scan, since completed tasks linger in the inbox. `newestFirst` sorts before limiting.
- `forecast` skips effectively completed or dropped tasks. `task.list`, `task.search` and `stats` check the plain `completed` flag.
- `task.complete` by name reports "already completed" or "already incomplete" when the task is in the other state.
- Destructive ops require `confirm` again, even though the CLI checks `--confirm`.
- Bulk ops take at most 100 items, and one failed item does not stop the others.
- Property reads that can throw are wrapped and fall back to a safe default.
