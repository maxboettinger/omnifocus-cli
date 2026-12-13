# Halve complexity, round 2: slow commands and leftover lines

**Goal:** Make `project list --full`, `project list --count` and `review` at least five times faster and cut the hand-written lines to at most 11,700, with no change in behavior and no loss of test coverage.
**Architecture:** Three layers stay: `src/commands` (Commander verbs), `src/core` (client, output, errors), `src/jxa/bridge.js` (one osascript call per command). The bridge already formats tasks inside OmniFocus with one `evaluateJavascript` call. This plan gives projects the same treatment and lets `review` and `collect` use both formatters.
**Tech stack:** TypeScript on Bun, Commander 13, Biome (tabs, double quotes, semicolons, 100 columns), pre-ES6 JXA in `src/jxa/bridge.js`. Test command `bun test`.
**Spec:** this document, section Design.
**Detail:** contracts
**Wave0:** none
**Coverage:** compact
**Max chars:** 60000
**Pin:** test/integration/surface.test.ts, test/integration/__snapshots__/surface.test.ts.snap, test/jxa/pins.test.ts, test/jxa/__snapshots__/pins.test.ts.snap, test/integration/completion-output.test.ts, test/integration/__snapshots__/completion-output.test.ts.snap
**Read first:** CLAUDE.md

## Global constraints

- The CLI surface is frozen: command names, aliases, flags, help text, JSON on stdout, JSON on stderr, human text, exit codes.
- The JSON response shape of every bridge op is frozen, key order included.
- No task edits a file on the Pin line. P1 creates its own pin files, and after that nobody changes them.
- Before DONE run `bun run check && bun run typecheck` and the task's tests. All are green.
- Never run a command that talks to the OmniFocus app unless the task's Notes name the exact command. `--help`, `--version` and `completion` are always safe.
- No new dependency. No compatibility shim survives the plan.
- `src/jxa/bridge.js` is pre-ES6: `var`, `function`, `for` loops only. Script strings passed to `evaluateJavascript` run inside OmniFocus and may use ES6.
- A task changes no file outside its Owns and Also-touches.
- Audit evidence is in `.superlite/research/audit-bridge.md`, `audit-src.md` and `audit-tests.md`. Read the sections your task names. Their line numbers refer to the code before this plan, so find code by name when lines have moved.
- Do not commit and do not push.

## Design

Success criteria:

- `.superlite/scratch/parity.ts` compares live output with the hashed baseline of commit 79db694 and ends with `PARITY OK`. Limits: `project-list-full` 3,500 ms (was 17,618), `project-list-count` 875 ms (was 4,373), `review` 656 ms (was 3,281).
- At most 11,700 hand-written lines, from 12,443. Count: `find src test scripts -type f \( -name '*.ts' -o -name '*.js' -o -name '*.sh' \) ! -path '*__snapshots__*' | xargs wc -l`.
- `bun run verify` is green. `bun run scripts/live-smoke.ts --confirm` exits 0 with `ok cleanup`.

Target shape: `formatProjects(of, ids, jxa)` sits next to `formatTasks` and is the only project formatter. Every slow op selects ids from batch reads and then makes one call into OmniFocus. Verbs pass parsed options through and print with `ctx.emit`.

| Area | Removed |
|---|---|
| Bridge | per-project and per-task Apple Events in `project.list`, `review`, `collect`; `formatProject`, `formatProjectCompact`; three copies of the edit sequence; four copies of the project lookup; unreachable checks |
| Source | option objects rebuilt key by key, hand-written JSON branches, client parameter annotations, two alias types, test-only cache parameters, a duplicated shell walker, comments that repeat the code |
| Tests | tests that repeat a pin row or a stronger test, option wiring tests with `helpers/parse.ts`, repeated fixtures |

Non-goals: removing a feature, human renderer, completion shell or the spinner; the "Needs a decision" table of `audit-src.md`; the two "Preserving: no" rows of `audit-bridge.md`; the notification script in section 3 of that audit; the two rows of `audit-tests.md` that lose coverage.

Rulings:

- Ruling: `parentFolder` is the constant `null` in `formatProjects` (because every project in the baseline of 79db694 has `null` there: JXA throws on that property and the old code fell back. A real folder name would change the JSON).
- Ruling: `formatProject` is deleted and the single-project ops use `formatProjects` with one id (because two formatters for one shape can drift; P1 pins `project.create`, `project.get`, `project.update` and `project.rename` first).
- Ruling: `project list` passes its four shared list options by name and spreads the rest (because the surface pin records key order, and a plain spread of `ctx.opts` follows the order of the flags typed).
- Ruling: `collect` filters batch reads instead of calling `whose()` (because each batch read on a `whose()` specifier runs the query again).
- Ruling: no version bump, no release and no new bench baseline in this plan.
- Ruling: line target 11,700 (because new pin tests add about 280 hand-written lines).
- Ruling: one pin task P1 owns the bridge pins and the completion pin (because lint allows one owner for the files on the Pin line).
- Ruling: no separate comment task; S2, S3 and S5 remove the redundant comments in the files they own (because a comment task after all src tasks edits their files again and makes the chain longer).
- Ruling: S5 writes all helpers in `test/helpers/env.ts` (because X1, X2 and X3 use them and can then run at the same time).

## Coverage

| Category | State | Basis |
|---|---|---|
| Scope and success criteria | settled | Design: success criteria and non-goals, approved by the owner |
| Persistence and migration | n/a | no stored data changes; the short-id cache file keeps its format |
| Interfaces and contracts | settled | Global constraints: surface and bridge JSON frozen; pins of P1 |
| Error handling and recovery | ruled | error strings and fallbacks stay; a failed project script reports `Could not read projects: ...` in the way `formatTasks` does |
| Performance and limits | settled | three limits in the success criteria, measured by check C1 |
| Testing strategy | settled | pins first, red proof before a test is deleted, live parity, live smoke |
| Security and privacy | settled | `parity.ts` prints field names, counts and timings only |
| Rollout | ruled | one PR, no release |

Ruling: a failed project script reports `Could not read projects: <error>` (because `formatTasks` already reports failures this way; cost if wrong: one error string on a path no test reaches).
Ruling: one PR and no release (because round 1 shipped the same way; cost if wrong: one extra PR).

## Main diagram

```mermaid
flowchart LR
  CMD["src/commands: verbs"] --> ACT["action.ts: ctx.emit"]
  CMD --> CLI["core/client.ts: call(op, params)"]
  CLI --> JXA["jxa/bridge.js: ops"]
  JXA --> SEL["JXA batch reads: ids, names, status, note"]
  JXA --> FT["formatTasks(of, ids, jxa)"]
  JXA --> FP["formatProjects(of, ids, jxa)"]
  SEL --> OF["OmniFocus"]
  FT --> OF
  FP --> OF
```

## File structure

- `src/jxa/bridge.js`: ops, one task formatter, one project formatter, `applyEdits`, `projectOp`.
- `src/commands/*.ts`: one file per noun or report, unchanged split.
- `src/core/client.ts`, `types.ts`, `output.ts`, `short-ids.ts`: unchanged responsibilities, fewer lines.
- `test/jxa/bridge-harness.ts`: fake OmniFocus with `Task` and `Project` registries and the shared fixture builders.
- `test/jxa/pins.test.ts`: exact JSON of the bridge ops this plan rewrites.
- `test/integration/completion-output.test.ts`: exact completion scripts.
- `test/helpers/env.ts`: env, TTY and short-id cache helpers.

## Task graph

```mermaid
flowchart LR
  P1[pins and harness]
  B1[formatProjects]
  B2[review and collect]
  B3[bridge duplication]
  S1[option passthrough and emit]
  S2[client, alias types, comments]
  S3[small helpers]
  S4[shell walker]
  S5[short-id seams and env helpers]
  X1[move and complete tests]
  X2[prune cli tests]
  X3[core unit duplicates]
  X4[option and program tests]
  X5[jxa fixtures]
  D1[docs]
  %% taskgraph
  P1 --> B1
  P1 --> S1
  P1 --> S2
  P1 --> S4
  P1 --> S5
  B1 --> B2
  B2 --> B3
  B3 --> X5
  S1 --> S3
  S2 --> X1
  S3 --> X1
  S4 --> X1
  S5 --> X1
  S2 --> X2
  S3 --> X2
  S4 --> X2
  S5 --> X2
  S2 --> X3
  S3 --> X3
  S4 --> X3
  S5 --> X3
  S2 --> X4
  S3 --> X4
  S4 --> X4
  S5 --> X4
  X1 --> D1
  X2 --> D1
  X3 --> D1
  X4 --> D1
  X5 --> D1
```

```mermaid
%% schedule
gantt
  title Predicted schedule (mm:ss)
  dateFormat X
  axisFormat %M:%S
  section lane 1
  P1 pins and harness :p1, 0, 247s
  S5 short-id seams and env helpers :s5, 247, 178s
  B3 bridge duplication :b3, 474, 112s
  X5 jxa fixtures :x5, 586, 166s
  D1 docs :d1, 773, 177s
  section lane 2
  S1 option passthrough and emit :s1, 247, 166s
  S3 small helpers :s3, 413, 203s
  X3 core unit duplicates :x3, 616, 157s
  section lane 3
  S2 client alias types and comments :s2, 247, 154s
  X1 move and complete tests :x1, 616, 148s
  section lane 4
  B1 formatProjects :b1, 247, 121s
  B2 review and collect :b2, 368, 106s
  X4 option and program tests :x4, 616, 136s
  section lane 5
  S4 shell walker :s4, 247, 94s
  X2 prune cli tests :x2, 616, 97s
```

critical path: P1 → S1 → S3 → X3 → D1 (15.8 min) · peak width 5 · predicted build 15.8 min · predicted total ≈ 22.5 min

The coordinator adds the predicted schedule with `sl plan_tools prune`. X5 does not wait for the src tasks: it deletes no test and runs only `test/jxa`.

## Package pin

**Probe entry:** none (test-only package)

### P1 pins and harness · Complexity 6 · Est. context 75k

**Owns:** test/jxa/pins.test.ts, test/jxa/__snapshots__/pins.test.ts.snap, test/jxa/project.test.ts, test/jxa/review.test.ts, test/integration/completion-output.test.ts, test/integration/__snapshots__/completion-output.test.ts.snap
**Also-touches:** test/jxa/bridge-harness.ts
**Components:** 3
**LOC owned:** 220
**Tests:** fast
**Model:** sonnet
**Est. time:** 5 min (3 components, about 220 LOC, fast tests)
**Consumes:** runBridge(doc: Record<string, unknown>, op: string, params?: Record<string, unknown>, opts?: RunBridgeOptions) -> BridgeResponse (existing) · buildProgram(client: OmniFocusClient) -> Command (existing) · generateCompletionScript(program: Command, shell: string) -> string (existing) · createMockClient() -> OmniFocusClient (existing)
**Produces:** makeProject(scalars: Record<string, unknown>, tasks?: Array<Record<string, unknown>>, inApp?: Record<string, unknown>) -> Record<string, unknown> · makeDisagreeingList(refs: Array<Record<string, unknown>>, batch: Record<string, unknown[]>) -> CallableFunction
e.g. `makeProject({ id: "p1", name: "Alpha" }, [{ id: "t1", completed: true }]).name() -> "Alpha"`
e.g. `makeProject({ id: "p1", name: "Alpha" }, [{ id: "t1", completed: true }]).flattenedTasks.completed() -> [true]`
e.g. `makeDisagreeingList([{ completed: () => false }], { completed: [true] }).completed() -> [true]`
e.g. `makeDisagreeingList([{ completed: () => false }], { completed: [true] })()[0].completed() -> false`
**Review Focus:** encoding: key order is compared, so every pin compares `JSON.stringify` strings, never parsed objects, and the completion snapshots hold the whole script text, tabs included; state: project ids and task ids live in separate registries
**Test code (contracts):** new file `test/jxa/pins.test.ts`. Each pin named `exact JSON` is `expect(JSON.stringify(data)).toMatchSnapshot()`. Before DONE read every snapshot and compare it with the values below. The other pins compare a short literal in the test.
- `project.list full: exact JSON`: two projects. `p1`: name `Alpha`, note `N`, status `on hold status`, flagged, sequential, one tag `Home`, dueDate, deferDate, both effective dates, creationDate and modificationDate set, two tasks of which one completed, and `inApp` `{ parentFolder: { name: "Work" } }`. `p2`: only id and name set, no tasks. Key order: `id, name, note, status, dueDate, deferDate, effectiveDueDate, effectiveDeferDate, flagged, sequential, completed, completionDate, creationDate, modificationDate, parentFolder, tags, taskCount, completedTaskCount`. `status` is `on hold` for p1 and `active` for p2. `parentFolder` is `null` for both.
- `project.list count: exact JSON`: same projects, rows `{ id, name, status, taskCount }` in that order.
- `project.list plain: names`: `["Alpha","Beta"]`.
- `project.list limit applies after activeOnly`: projects all done, open, open, with `{ activeOnly: true, limit: 1, count: true }`: only the first open project.
- `project.create: exact JSON`: params `{ name: "New", note: "X", status: "onhold", sequential: true, flag: true }` on a document without projects return `{ id, name, project }`. `project` has the 18 keys with name `New`, note `X`, status `on hold`, `flagged` and `sequential` true, `taskCount` 0 and `completedTaskCount` 0.
- `project.get, project.update and project.rename: exact JSON`: one snapshot per op. `get` ends with `overdueCount, completionPercentage` after the 18 keys. `update` with `{ id, name: "New", note: "X", noteAppend: "Y", status: "onhold", flag: true }` returns `{ id, changes, project }`, and `project` shows the new values. `rename` returns `{ id, oldName, newName, project }`.
- `review: exact JSON`: `meta` is removed from the result first. Completed tasks: one with tags `["a","b"]`, project `Errands`, estimate 15 and note `n`; one without a project; one in a project named `Inbox`; one completed 30 days ago, which is left out. Expected: `completedTasks` with keys `name, id, note, project, tags, completionDate, estimatedMinutes`, the second task with project `No Project`, the third with project `Inbox`, `summary` with exact `byProject` and `byDay`, and `projectProgress` with one active project. An on-hold project and an active project without tasks are absent.
- `collect: exact JSON`: the same tasks. Row keys `omnifocus_id, name, project, completion_date, tags, estimated_minutes, note`. An estimate of 0 gives `null`, a missing note gives `""`, no project gives `No Project`.
- `task.update changes`: `{ incomplete, name, note: "", noteAppend, flag, project }` on a fixture task gives `["marked incomplete","renamed → New","note set","note appended","flagged","moved to project: Errands"]`. The same op with an unknown project ends with `project lookup failed: Project not found: "Nope"`.
- `bulk.update changes`: one item with the same fields, the project given as `errand` and `note: ""`, gives `["uncompleted","renamed → New","note appended","flagged","moved to errand"]`. An unknown project gives `project move failed: Project not found: "Nope"`.
- `inbox.process changes`: `{ id, complete, incomplete, name, note: "", noteAppend, flag, project }` gives `["completed","renamed → New","note set","note appended","moved to project: Errands","flagged"]`.
- new file `test/integration/completion-output.test.ts`: `completion bash output is unchanged`, `completion zsh output is unchanged` and `completion fish output is unchanged`: `generateCompletionScript(buildProgram(createMockClient()), shell)` matches its snapshot.

**Steps:** 1 extend the harness, 2 move `project.test.ts` and `review.test.ts` to `makeProject`, 3 write the pins, run them on the unchanged code to record the snapshots and run them again: PASS, 4 red proof in `src/jxa/bridge.js`, one at a time, each reverted with `git checkout -- src/jxa/bridge.js`: swap the keys `flagged` and `sequential` in `formatProject`, change `"No Project"` in `review`, change `"moved to "` in `bulk.update`. Then change `'subcommand'` to `'verb'` in `generateZsh`, see the zsh test red, and run `git checkout -- src/commands/completion.ts`. Report the four red lines as `Red run:`, 5 full `bun test`.
**Notes:** `audit-bridge.md` section 5. The completion pin is needed because `surface.test.ts` does not cover `completion` output. The harness can run `project.create` after one addition: a `Project` constructor on the fake app that returns `makeProject` with a fresh id `new-<n>` and the given properties. The test document has an empty `flattenedProjects` and `projects: { push }`. `makeProject` returns a mutable project: every property is a zero-argument getter, an assignment is visible to later reads, and `flattenedTasks` is the specifier itself from `makeDisagreeingList`. That specifier materializes refs that all say `completed: false` and `dueDate: null`, while its batch getters `completed()` and `dueDate()` return the real task values. `makeProject` registers the live record in a new `projectRegistry`. `evaluateOmniScript` passes a `Project` global with `byIdentifier(id)`, which returns `null` for an unknown id and else an object with `name`, `id.primaryKey`, `note`, `dueDate`, `deferDate`, `effectiveDueDate`, `effectiveDeferDate`, `flagged`, `sequential`, `completed`, `completionDate`, `parentFolder`, `tags` (`[{ name }]`), `flattenedTasks` (`[{ completed }]`) and `task` (`{ added, modified }`, from `creationDate` and `modificationDate`), then overridden by `inApp`. The JXA project has no `parentFolder` getter, as in the real app. The harness runs a script in-app when it contains `formatTaskIds` or `formatProjectIds`. An empty element array answers the batch getters `id`, `name`, `status`, `note`, `completed` and `completionDate` with `[]`. For `collect`, give `flattenedTasks` a `whose` that returns the refs of the recent completed tasks in order; the rewritten op will not call it. Give the two tasks of `review.test.ts` unique ids. Use whole-second dates. The five `.ts` files together grow by at most 180 lines; snapshot files do not count. Do not edit a file under `src` apart from the red proof.

## Package bridge

**Probe entry:** none (the bridge writes to the owner's live OmniFocus database)

### B1 formatProjects · Complexity 8 · Est. context 75k

**Owns:** test/jxa/project-reads.test.ts
**Also-touches:** src/jxa/bridge.js, test/jxa/bridge-harness.ts
**Components:** 1
**LOC owned:** 110
**Tests:** fast
**Model:** opus
**Est. time:** 5 min (1 component, about 110 LOC, fast tests)
**Consumes:** makeProject(scalars: Record<string, unknown>, tasks?: Array<Record<string, unknown>>, inApp?: Record<string, unknown>) -> Record<string, unknown> (P1)
**Produces:** none (internal to `src/jxa/bridge.js`: `formatProjects(of, ids, jxa)` returns one object per id, in order; `formatProjectRef(of, project)` formats one JXA project)
**Review Focus:** encoding: dates are ISO strings cut to whole seconds or `null`, `note` is `""` when empty, `parentFolder` is always `null`; state: the same projects in the same order for every mix of `search`, `status`, `folder`, `activeOnly` and `limit`
**Test code (contracts):** new file `test/jxa/project-reads.test.ts`
- `project.list full formats all projects with one evaluateJavascript call`: three projects registered with `makeProject`, and a `makeCountingList` with the same ids as `flattenedProjects`. The response is ok, exactly one entry of `scripts` contains `formatProjectIds`, every value in `item` is 0, and `batch` is 1 for each of `name`, `id`, `status`, `note`.
- `project.list count reads no notes`: the same setup with `{ count: true }`: `batch.note` is undefined.
- `project.list limit formats only the projects it returns`: `{ full: true, limit: 1 }` without `activeOnly`: the payload in the script holds one id.
- `test/jxa/pins.test.ts` and every other `test/jxa` test are green without edits.

**Steps:** 1 run the parity command once before any edit and keep its output, 2 failing tests, 3 add `FORMAT_PROJECTS_SCRIPT` and `formatProjects`, 4 rewrite `project.list`, 5 replace `formatProject(...)` in `project.create`, `project.get`, `project.update` and `project.rename` with `formatProjectRef(of, project)` and delete `formatProject` and `formatProjectCompact`, 6 parity until `PARITY OK`, 7 full `bun test`.
**Notes:** `audit-bridge.md` sections 1 and 2. The payload key is `formatProjectIds`. `jxa[i]` is `{ note, status }` read through JXA: `note` because the in-app note text differs for some items, `status` because its JXA string is the output contract (strip ` status`, lower-case, `active` when unreadable). All other fields come from the script, in the key order of the pin. `parentFolder` is the literal `null`. `project.list`: batch-read `name`; batch-read `status` when `p.status`, `p.full` or `p.count` is set; filter by search and status; return plain names without reading `id` unless `full`, `count` or `activeOnly` is set; else format the remaining ids in one call, apply `activeOnly` (`taskCount > completedTaskCount`), then `limit`. `full` wins over `count`. A failed script throws `Could not read projects: <error>`.
Three live risks, decided by parity: (1) `creationDate` and `modificationDate` are probably on `project.task` (`added`, `modified`), and a field that the baseline has as `null` stays `null`; (2) in-app `project.flattenedTasks` may hold other tasks than the JXA one, for example the root task, so compare `taskCount` and `completedTaskCount`; (3) in-app dates carry milliseconds, so use the whole-second `iso` of `FORMAT_TASKS_SCRIPT`. Fallback when parity shows differences you cannot remove: read the 13 scalars as JXA batches and take only tags and counts in-app. If the real app places a property elsewhere than the harness fake, correct the fake too.
Parity also prints timings: `project-list-full` at most 3,500 ms, `project-list-count` at most 875 ms. A DIFF line that was already there in step 1 comes from a changed database: report it as a concern and do not chase it. The only command you may run against OmniFocus, from the worktree root, read-only: `bun /Users/max/github/omnifocus-cli/.claude/worktrees/superlite-halve-complexity-round-2/.superlite/scratch/parity.ts`.

### B2 review and collect · Complexity 6 · Est. context 60k

**Owns:** test/jxa/review-reads.test.ts
**Also-touches:** src/jxa/bridge.js
**Components:** 1
**LOC owned:** 90
**Tests:** fast
**Model:** sonnet
**Est. time:** 4 min (1 component, about 90 LOC, fast tests)
**Consumes:** makeProject(scalars: Record<string, unknown>, tasks?: Array<Record<string, unknown>>, inApp?: Record<string, unknown>) -> Record<string, unknown> (P1)
**Produces:** none (internal to `src/jxa/bridge.js`)
**Review Focus:** encoding: a task without a project is `No Project` in both ops, a task in a project named `Inbox` is `Inbox`; state: a project with an unreadable status counts as active
**Test code (contracts):** new file `test/jxa/review-reads.test.ts`
- `review formats tasks and projects with one script each`: two recent completed tasks and two active projects. One script contains `formatTaskIds`, one contains `formatProjectIds`, and a `makeCountingList` as `flattenedTasks` (its records also registered with `makeJxaObject`) shows no read in `item`.
- `collect reads tasks in batches`: the same counting setup without a `whose` function. The response is ok and `item` shows no read.
- `test/jxa/pins.test.ts`, `review.test.ts` and `format-tasks.test.ts` are green without edits.

**Steps:** 1 run the parity command once before any edit and keep its output, 2 failing tests, 3 implement, 4 parity until `PARITY OK`, 5 full `bun test`.
**Notes:** `audit-bridge.md` sections 1 and 2. The trap: `FORMAT_TASKS_SCRIPT` returns `'Inbox'` for a task without a project. Make the script return `null` there and add a fourth parameter to `formatTasks(of, ids, jxa, noProject)` that replaces `null` with `noProject || "Inbox"`. `review` and `collect` pass `"No Project"` and never compare with the string `Inbox`. `review` tasks: select indexes from the batch reads, call `formatTasks` once, take only `project` (`|| "No Project"`) and `tags` from each row, keep name, id, note, estimate and date from the batches, and delete `ft()`. A `null` row gives `No Project` and `[]`. `review` projects: batch `id` and `status`, keep those whose status string is `active status` or unreadable, call `formatProjects` once with an empty `jxa`, use `name`, `taskCount` and `completedTaskCount`, and skip projects without tasks. `collect`: batch-read `completed`, `completionDate`, `id` and `note`, keep completed tasks with a date strictly after the cutoff (`review` keeps `>=`), call `formatTasks` once, and take `estimated_minutes` and `completion_date` from the row. The timing limit for `review` is 656 ms. A DIFF line that was already there in step 1 is a concern to report, not yours to fix. The only command you may run against OmniFocus, from the worktree root, read-only: `bun /Users/max/github/omnifocus-cli/.claude/worktrees/superlite-halve-complexity-round-2/.superlite/scratch/parity.ts`.

### B3 bridge duplication · Complexity 6 · Est. context 65k

**Owns:** src/jxa/bridge.js
**Components:** 1
**LOC owned:** 110
**Tests:** fast cmd=bun test test/jxa test/integration/surface.test.ts
**Model:** sonnet
**Est. time:** 5 min (1 component, about 110 LOC, fast tests)
**Consumes:** none
**Produces:** none (internal to `src/jxa/bridge.js`: `applyEdits(of, doc, task, p, style)`, `projectOp(precheck, run)`)
**Review Focus:** state: each op keeps its own order of edits; encoding: change strings and error strings are unchanged
**Test code (contracts):**
- every `test/jxa` test and the surface pin are green without edits.
- `src/jxa/bridge.js` has at least 30 lines fewer than when the task started.

**Steps:** 1 run the parity command once before any edit and keep its output, 2 `applyEdits`, 3 `projectOp`, 4 forecast row, 5 unreachable checks, 6 notification runner, 7 parity until `PARITY OK`, 8 full `bun test`. Run `bun test test/jxa` after each of steps 2 to 6.
**Notes:** `audit-bridge.md` sections 3 and 4, only these rows.
`applyEdits` returns the change list for complete, incomplete, name, note, note append, `applyTaskProps` and project move. `style` fields per op:
`task.update`: incomplete text `marked incomplete`; note set when not null or undefined, text `note set`; project after the props; moved text `moved to project: ` plus the project's real name; failed text `project lookup failed: `.
`inbox.process`: the same, but `incomplete` is ignored and the project moves before the props.
`bulk.update`: incomplete text `uncompleted`; note set only when not empty, text `note updated`; project after the props; moved text `moved to ` plus the input string; failed text `project move failed: `.
The callers keep their own responses.
`projectOp(precheck, run)` serves `project.get`, `project.update`, `project.rename` and `project.delete`. Order: the `Project query or id required` check, then `precheck(p)` (an error string or `null`: rename has `New name required`, delete has `Delete requires confirm: true for safety`), then the lookup with `failFrom`, then `run(of, doc, p, project)`.
Forecast row: set the fixed values (`completed`, `dropped`, `effectivelyCompleted`, `effectivelyDropped`, `inInbox` false, `completionDate` null), the raw batch estimate (0 stays 0) and `daysOverdue` on the formatted task, then copy the keys in the order of `FORECAST_KEYS` in `test/jxa/format-tasks.test.ts`.
Unreachable checks: in `parseDate` the empty check and the code after the pattern match, the empty checks in `resolveDate` and `normalizeProjectStatus`, the `Unsupported notification operation` line, the `taskIds array required` line, and `seenIdx` in `forecast`.
Inline `runTaskNotificationOperation` into `notificationOp`. Change nothing else in the notification script: no harness test runs it.
Out of scope: `inbox.list`, the inbox scan in `inbox.process`, and every catch block. The only command you may run against OmniFocus, from the worktree root, read-only: `bun /Users/max/github/omnifocus-cli/.claude/worktrees/superlite-halve-complexity-round-2/.superlite/scratch/parity.ts`. It covers reads only, so change write paths mechanically.

## Package src

**Probe entry:** none (the CLI writes to the owner's live OmniFocus database and probes append fuzzed arguments)

### S1 option passthrough and emit · Complexity 4 · Est. context 50k

**Owns:** src/commands/project.ts, src/commands/folder.ts, src/commands/review.ts
**Also-touches:** src/commands/forecast.ts, src/commands/stats.ts, src/commands/collect.ts
**Components:** 2
**LOC owned:** 120
**Tests:** fast cmd=bun test test/integration
**Model:** sonnet
**Est. time:** 4 min (2 components, about 120 LOC, fast tests)
**Consumes:** ActionContext.emit(data: T, human: (data: T) => void) -> void (existing)
**Produces:** none (the `register*` functions keep their signatures)
**Review Focus:** protocol: the key order of every client call is part of the surface pin
**Test code (contracts):**
- `test/integration` is green without edits, the surface pin included.
- `grep -n "outputJson" src/commands/stats.ts src/commands/review.ts src/commands/forecast.ts src/commands/collect.ts` prints nothing.
- the six files together have at least 45 lines fewer.

**Steps:** 1 option passthrough, 2 `ctx.emit` in the four report verbs, 3 checks.
**Notes:** `audit-src.md` section 2, items 1 and 2. `project add`: `{ name, ...(ctx.opts as Omit<ProjectCreateOptions, "name">) }`. `project update`: `{ query: ref, ...(ctx.opts as ProjectUpdateOptions) }`, with `query` first. `project list`: `const { search, count, activeOnly, limit, ...rest } = ctx.opts as ProjectListOptions`, then `{ search, count, activeOnly, limit, ...rest }`. A plain spread fails the pin row with every flag, because the audit missed that the pin records key order. `folder list`: `ctx.opts as Parameters<OmniFocusClient["listFolders"]>[0]`. `forecast` and `review` pass `ctx.opts` with a cast to `ForecastOptions` and `ReviewOptions`. Use the option types that `src/core/types.ts` exports today and do not edit that file. The human renderer of each report becomes the second argument of `ctx.emit`.

### S2 client, alias types and comments · Complexity 3 · Est. context 50k

**Owns:** src/core/client.ts, src/core/types.ts, src/commands/action.ts, src/commands/options/common.ts, src/commands/options/refs.ts, src/commands/options/task-fields.ts, src/core/bridge.ts, src/core/ui/progress.ts, src/core/ui/colors.ts, src/core/ui/terminal.ts
**Components:** 2
**LOC owned:** 80
**Tests:** fast cmd=bun run check && bun run typecheck && bun test
**Model:** sonnet
**Est. time:** 4 min (2 components, about 80 LOC, fast tests)
**Consumes:** none
**Produces:** none (`createClient`, `unwrapBridgeResponse`, `timeoutFor` and `OmniFocusClient` keep their signatures)
**Review Focus:** protocol: every method sends the same op and the same params; state: outside `client.ts` and `types.ts` the diff shows only comment and blank lines
**Test code (contracts):**
- `bun run typecheck` passes with the files under Owns as the only changed files.
- in the eight files other than `client.ts` and `types.ts`, every line that `git diff` removes or adds is a comment line or a blank line.
- `grep -rnE "TaskNotificationListOptions|TaskNotificationDeleteOptions|TaskNotificationClearOptions|FolderListOptions" src test` prints nothing.
- the ten files together have at least 65 lines fewer.

**Steps:** 1 drop the parameter annotations in `createClient`, 2 remove the four alias types, 3 read the three `docs.md` files under `src/commands` and `src/core`, 4 delete or shorten comments, 5 checks.
**Notes:** `audit-src.md` section 2, items 10 and 13. Comments: item 13 lists the places. Delete a comment when it repeats the name or the code below it, or a fact in a `docs.md`. Keep a comment that gives a reason, an invariant, a trap or a unit, for example the inherited completion state. Do not edit a `docs.md`. The return type `OmniFocusClient` types the arrow parameters. In the interface use `TaskRefOptions`, `ListBase`, `TaskRefOptions & { notificationId: string }` and `TaskRefOptions & { confirm?: boolean }` in place of the aliases. Keep `OFProjectCompact`, `BridgeCandidateDetail`, `BridgeCandidate` and every `OFTask` field.

### S3 small helpers · Complexity 5 · Est. context 55k

**Owns:** src/core/output.ts, src/commands/notification.ts, src/commands/task.ts, src/commands/stats.ts, src/commands/collect.ts, src/commands/forecast.ts
**Components:** 3
**LOC owned:** 70
**Tests:** fast cmd=bun test test/integration test/core
**Model:** sonnet
**Est. time:** 4 min (3 components, about 70 LOC, fast tests)
**Consumes:** none
**Produces:** formatDateShort(iso: string) -> string · formatShortId(shortId: number, width?: number) -> string · percent(part: number, total: number) -> number
**Review Focus:** encoding: human text is byte-identical (surface pin test `human mode: output text is unchanged`)
**Test code (contracts):**
- `test/integration` and `test/core` are green without edits.
- `grep -rn "taskShortIds\|toJsonResult" src` prints nothing.
- the six files together have at least 53 lines fewer.

**Steps:** one item at a time, `bun test test/integration test/core` after each, comments last.
**Notes:** `audit-src.md` section 2. Item 13, only for `output.ts`: delete a comment when it repeats the name or the code below it, or a fact in `src/core/docs.md`. Keep a comment that gives a reason, an invariant, a trap or a unit, for example why `undefined` means the user's locale. Item 3: replace the `query` and `id` pair in the five notification calls with `...resolveTaskRef(ref, ctx.opts.id as string | undefined)` as the first entry. Item 4: export `formatDateShort` from `output.ts`; `formatShortId` returns the dimmed number, padded to `width` (default: its own length), plus one trailing space; use both in `formatTaskLine` and `collect.ts`. Item 7: delete `taskShortIds`; the callers use `assignShortIds(tasks.map((t) => t.id))` and `assignShortIds([task.id])`. Item 9: `resolveFormat` becomes one return of `jsonFlag || !process.stdout.isTTY ? "json" : "human"`. Item 12: fold `toJsonResult` into the loop of `registerComplete`; the key order `ref, ok, ...data` and `ref, ok, error, candidates` stays, with `candidates` only when there are any. Item 14: `percent` is 0 when `total` is 0, else the rounded percentage; use it for the four ratios in `stats.ts` and in `formatProjectDetail`, not for the average estimate.

### S4 shell walker · Complexity 4 · Est. context 35k

**Owns:** src/commands/completion.ts
**Components:** 1
**LOC owned:** 50
**Tests:** fast cmd=bun test test/integration
**Model:** sonnet
**Est. time:** 3 min (1 component, about 50 LOC, fast tests)
**Consumes:** none
**Produces:** none (`generateCompletionScript` and `registerCompletionCommand` keep their signatures)
**Review Focus:** encoding: the three scripts are byte-identical
**Test code (contracts):**
- `test/integration/completion-output.test.ts` and `completion.test.ts` are green without edits.
- `src/commands/completion.ts` has at least 12 lines fewer.

**Steps:** 1 write the shared walker, 2 use it in `generateBash` and `generateZsh`, 3 checks.
**Notes:** `audit-src.md` section 2, item 11. One local function `walk(tree, suffix, onNoun, onVerb)` visits each noun with children, then each of its verbs with children, and passes the node or nodes and the variable name (`varName(noun.name, suffix)` or `varName(noun.name, verb.name, suffix)`). The suffix is `verbs` for bash and `cmds` for zsh. `generateFish` stays as it is.

### S5 short-id seams and env helpers · Complexity 4 · Est. context 50k

**Owns:** src/core/short-ids.ts, test/core/short-ids.test.ts, test/helpers/env.ts
**Also-touches:** test/integration/cli.test.ts, test/core/output.test.ts
**Components:** 2
**LOC owned:** 160
**Tests:** fast cmd=bun test test/core test/integration
**Model:** sonnet
**Est. time:** 5 min (2 components, about 160 LOC, fast tests)
**Consumes:** withEnv(env: Record<string, string | undefined>, fn: () => T) -> T (existing)
**Produces:** useTempShortIdCache() -> void · asTerminal(fn: () => T) -> T · assignShortIds(ofIds: string[]) -> Map<string, number> · peekShortId(ofId: string) -> number | undefined · resolveTaskRef(ref: string | undefined, explicitId?: string) -> TaskRef · resolveTaskId(id: string) -> string
e.g. `asTerminal(() => process.stdout.isTTY) -> true`
e.g. `asTerminal(() => process.env.NO_COLOR) -> "1"`
e.g. with `useTempShortIdCache()` active: `assignShortIds(["ofIdA", "ofIdB"]).get("ofIdB") -> 2`
**Review Focus:** state: no test reads or writes the user's real short-id cache file; numbers are never reused after pruning; every helper in `env.ts` restores the environment, also after a throw and after a rejected promise
**Test code (contracts):** every existing test name in `test/core/short-ids.test.ts` stays, and each test uses its own temp cache through `OF_SHORT_ID_CACHE`.
- `prunes oldest entries beyond the cap without reusing numbers`: the cache file is seeded with `counter: 10000` and the aliases `old-1` to `old-10000`. `assignShortIds(["new-a", "new-b"])` returns 10001 and 10002, then `resolveTaskId("1")` is `"1"` and `resolveTaskId("10002")` is `"new-b"`.
- `keeps currently listed tasks even when pruning`: the same seed. `assignShortIds(["old-1", "new-a"])` keeps 1 for `old-1`, and `resolveTaskId("2")` is `"2"`.
- `grep -rnE "cachePath: |\{ cachePath|ShortIdOptions|maxEntries" src test` prints nothing.
- `grep -rn "withStreamWrite" test src` prints nothing.
- `src/core/short-ids.ts` has at least 10 lines fewer, and `test/helpers/env.ts` has no more lines than before.

**Steps:** 1 helpers in `env.ts`, 2 rewrite the tests to the env variable: PASS on the old code except the two pruning tests, 3 remove `ShortIdOptions` and every `opts` parameter, 4 in `cli.test.ts` and `output.test.ts` drop the `{ cachePath }` argument of `assignShortIds` (the env variable already points there), 5 comments in `short-ids.ts`, 6 checks.
**Notes:** `audit-src.md` section 2, items 8 and 13, and `audit-tests.md` section 4, rows temp cache and `helpers/env.ts`. `useTempShortIdCache()` is called at file or describe level. It registers `beforeEach`, which points `OF_SHORT_ID_CACHE` at a new temp folder, and `afterEach`, which restores the old value and removes the folder. `asTerminal(fn)` runs `fn` with `NO_COLOR=1` and stdout as a TTY. `withEnv` and `withStreamTTY` share one local function for "run, then restore, also for a promise"; their signatures stay. Delete `withStreamWrite`, which nothing uses. Comments: delete one that repeats the code or a fact in `src/core/docs.md`; keep why a counter cannot lag its aliases and why the rename is atomic. The cap of 10,000 stays a module constant. `shortIdCachePath()` stays. Internal helpers such as `loadCache` and `saveCache` may call it themselves. The last grep may match a plain local variable in a test only when it is not passed to a short-id function; name such a variable `cacheFile`.

## Package tests

**Probe entry:** none (test-only package)

Contract for X1 to X4, called the red-proof rule: before you delete a test, copy the working folder without `.git` and `node_modules` into a new temp folder, link `node_modules` there, break the covered behavior in that copy, and run the covering test named in the audit. Delete the original test only when the covering test goes red. A test without a red covering test stays, and the report names it. The report lists one line per deleted test: the test, the break, and the red covering test. Only rows with "coverage lost: none" are in scope.

### X1 move and complete tests · Complexity 4 · Est. context 40k

**Owns:** test/fixtures/mock-client.ts, test/integration/move.test.ts, test/integration/complete.test.ts
**Components:** 2
**LOC owned:** 60
**Tests:** fast cmd=bun test test/integration test/core
**Model:** sonnet
**Est. time:** 4 min (2 components, about 60 LOC, fast tests)
**Consumes:** runCommand(argv: string[], client?: OmniFocusClient) -> Promise<RunResult> (existing) · useTempShortIdCache() -> void (S5) · asTerminal(fn: () => T) -> T (S5)
**Produces:** none (tests only)
**Review Focus:** state: no test leaks `OF_SHORT_ID_CACHE` into the next one
**Test code (contracts):**
- `move.test.ts` and `complete.test.ts` no longer assign `process.env.OF_SHORT_ID_CACHE` and do not import `mkdtempSync`.
- the three files together have at least 100 lines fewer.

**Steps:** 1 red-proof the deletions, 2 rewrite the two test files on the helpers of `env.ts`, 3 checks.
**Notes:** `audit-tests.md` section 2 (move and complete), section 4 (rows `move:122-194` and temp cache) and section 5 (rows 1 and 2). Do not edit `test/helpers/env.ts`. Delete in `move.test.ts`: `--defer and --planned set the other fields...`, `with --id, a sole positional is the date...`, `JSON output is the update result...`. Delete in `complete.test.ts`: `of task complete --incomplete reopens...`, `JSON output is the bare result object`, `JSON output is an array of per-reference results`. Keep the `clear` test in `move.test.ts`. In `mock-client.ts` use `MOCK_TASK.notifications?.[0] as OFTaskNotification` without the fallback object.

### X2 prune cli tests · Complexity 5 · Est. context 50k

**Owns:** test/integration/cli.test.ts
**Components:** 1
**LOC owned:** 60
**Tests:** fast cmd=bun test test/integration test/core
**Model:** sonnet
**Est. time:** 4 min (1 component, about 60 LOC, fast tests)
**Consumes:** useTempShortIdCache() -> void (S5) · asTerminal(fn: () => T) -> T (S5)
**Produces:** none (tests only)
**Review Focus:** protocol: the guards for `inbox process-many` without `--confirm` stay covered
**Test code (contracts):**
- `a filled limit warns on stderr`: one `test.each` over `inbox list`, `task list`, `task search test` and `tag tasks urgent` with `--limit 2 --json` and a client that returns two tasks. Stdout parses to two items and stderr names `--limit`.
- `test/integration/cli.test.ts` has at most 370 lines (640 today).

**Steps:** 1 red-proof the deletions, 2 delete, 3 fold the limit tests, 4 use the helpers, 5 checks.
**Notes:** `audit-tests.md` section 2, table `integration/cli.test.ts`, and section 4, rows "limit notices" and "temp short-id cache setup". Delete: notification `add` and `update` call tests; `inbox add in human mode does not print undefined`; `inbox process-many calls processInbox for each stdin item`; `inbox process --delete --confirm calls processInbox...`; `inbox process-many with delete item and no --confirm exits with error`; `looks the task up by id instead of searching`; `task delete without --confirm exits with error`; the describe block `short id references`; the `task delete confirmation...` and `task update prints the task name...` tests; `bulk add validates names, then calls bulkCreate...`. Keep all others, above all the `delete:1` bypass test, the test that strips a `confirm` from stdin, and `prints no limit notice for a single-task id lookup`. Replace `runHuman` with `asTerminal`.

### X3 core unit duplicates · Complexity 4 · Est. context 55k

**Owns:** test/core/output.test.ts, test/core/errors.test.ts, test/core/client.test.ts, test/core/parsers.test.ts, test/jxa/stdin-command.test.ts
**Components:** 2
**LOC owned:** 90
**Tests:** fast cmd=bun test test/core test/jxa test/integration
**Model:** sonnet
**Est. time:** 5 min (2 components, about 90 LOC, fast tests)
**Consumes:** useTempShortIdCache() -> void (S5)
**Produces:** none (tests only)
**Review Focus:** encoding: each table row keeps the exact expected string of the test it replaces
**Test code (contracts):**
- `task status cue`: one `test.each` with a row per case of the describe block `task status cues` that compares a whole line. `project status cue`: one `test.each` with rows for active, done, dropped and on hold.
- the five files together have at least 150 lines fewer.

**Steps:** 1 red-proof the deletions, 2 delete, 3 tables, 4 temp cache helper, 5 checks.
**Notes:** `audit-tests.md` section 2 "Unit tests" and section 4 rows 1 and "temp short-id cache setup". Delete: `returns json when jsonFlag is true`; `includes task name`; `renders without a prefix when no short id is provided`; the describe block `formatProjectLine`; `includes structured candidates from a BridgeError`; in `errors.test.ts` the `ConfirmationRequiredError` block; in `client.test.ts` `BridgeError includes candidates from response`; in `parsers.test.ts` the blocks `parseDurationOrClear` and `collectRepeatable`; in `stdin-command.test.ts` `plain argv commands still work unchanged`. Keep `extends CLIError` and `timeoutFor`. Keep the strike-through and detail-view cases, as tests or as rows.

### X4 option and program tests · Complexity 3 · Est. context 35k

**Owns:** test/commands/options/refs.test.ts, test/commands/options/task-fields.test.ts, test/commands/options/common.test.ts, test/helpers/parse.ts, test/integration/program.test.ts
**Components:** 2
**LOC owned:** 20
**Tests:** fast cmd=bun test test/commands test/integration
**Model:** sonnet
**Est. time:** 4 min (2 components, about 20 LOC, fast tests)
**Consumes:** none
**Produces:** none (tests only)
**Review Focus:** protocol: the surface pin goes red for a renamed alias, a removed flag and a wrong option mapping
**Test code (contracts):**
- `throws ConfirmationRequiredError naming the action when --confirm is absent`: calls `requireConfirm({}, "task delete")` directly and keeps both assertions, the exact message included. It is the only test left in `common.test.ts`.
- `test/helpers/parse.ts`, `refs.test.ts` and `task-fields.test.ts` are gone, and `grep -rn "helpers/parse" test` prints nothing.
- `program.test.ts` has at least 95 lines fewer and keeps `--version reports the package.json version` and the block `progress gating by output format`.

**Steps:** 1 red-proof the deletions, 2 delete, 3 checks.
**Notes:** `audit-tests.md` sections 2 and 3. In `program.test.ts` delete the four alias tests and the block `program signature`. For the option tests break one mapping at a time in the copy: in `readTaskEdits`, `taskDateOptions`, `taskRefArgument`, `projectRefArgument`, `limitOption` and `listQueryOptions`.

### X5 jxa fixtures · Complexity 5 · Est. context 65k

**Owns:** test/jxa/task-list.test.ts, test/jxa/tag.test.ts, test/jxa/task-search.test.ts, test/jxa/task-complete.test.ts, test/jxa/forecast.test.ts, test/jxa/task-create.test.ts, test/jxa/bridge-harness.ts
**Components:** 2
**LOC owned:** 120
**Tests:** fast cmd=bun test test/jxa
**Model:** sonnet
**Est. time:** 5 min (2 components, about 120 LOC, fast tests)
**Consumes:** makeDisagreeingList(refs: Array<Record<string, unknown>>, batch: Record<string, unknown[]>) -> CallableFunction (P1)
**Produces:** jxaTask(name: string, overrides?: Record<string, unknown>) -> Record<string, unknown> · whoseByName(refs: Array<Record<string, unknown>>) -> CallableFunction
**Review Focus:** state: no test is deleted here, and every assertion keeps its expected value
**Test code (contracts):**
- `bun test test/jxa` runs as many cases as before the task.
- `task.list filter`: one `test.each` over `overdue`, `due-soon`, `flagged`, `available` and `all` with limit 2, with the expected names of today's five tests. `task.list inbox limit`: one `test.each` over the limits 5 and 2.
- the seven files together have at least 90 lines fewer.

**Steps:** 1 note the case count of `bun test test/jxa`, 2 add the two harness helpers, 3 change one test file at a time, 4 red proof in a temp copy: make `tag.tasks` read `completed` from materialized refs and see a `tag.test.ts` case red, make `task.search` read names per task and see its read-count test red, 5 checks.
**Notes:** `audit-tests.md` section 4, rows 2, 3 and `task-list:63-99`. `jxaTask` returns `name`, `id` (`id-<name>`), `note: ""`, `completed: false`, `flagged: false`, `blocked: false`, `tags: []`, and `null` for `dueDate`, `deferDate`, `plannedDate`, `estimatedMinutes` and `completionDate`, then the overrides. It leaves out `dropped`, `effectivelyCompleted` and `effectivelyDropped`, because some tests check what happens when OmniFocus withholds them. `forecastTask` in `forecast.test.ts` becomes a call that adds the two effective flags as `false`, and the case that omits them calls `jxaTask` directly. `task-complete.test.ts` adds `markComplete: null` and `markIncomplete: null` as overrides. `whoseByName(refs)` returns a `whose` function for `{ name: "x" }` and `{ name: { _contains: "x" } }`, ignoring case, that answers with the matching refs; a ref's `name` is a getter. Use it in `task-complete.test.ts` and twice in `task-create.test.ts`. `makeTag` uses `makeDisagreeingList`. The read-count test in `task-search.test.ts` uses `makeCountingList` and registers its records with `makeJxaObject`.

## Package docs

**Probe entry:** none (documentation)

### D1 docs · Complexity 2 · Est. context 35k

**Owns:** CHANGELOG.md, src/commands/docs.md, src/core/docs.md, src/core/ui/docs.md, src/jxa/docs.md, test/docs.md
**Components:** 1
**LOC owned:** 30
**Tests:** fast cmd=test -z "$(grep -lE 'helpers/parse|formatProjectCompact|collect. still use|readTaskRef' src/commands/docs.md src/core/docs.md src/core/ui/docs.md src/jxa/docs.md test/docs.md)"
**Model:** sonnet
**Est. time:** 3 min (1 component, about 30 LOC, fast tests)
**Consumes:** none
**Produces:** none (documentation)
**Review Focus:** protocol: no document names a removed file or function
**Test code (contracts):**
- the `cmd=` check prints nothing and exits 0.
- the table under `Changed` in the `Unreleased` section of `CHANGELOG.md` has three more rows: `project list --full` (before 17618 ms), `project list --count` (before 4373 ms) and `review` (before 3281 ms), each with its after value.
- `git diff --stat scripts/bench-baseline.json` prints nothing.

**Steps:** 1 run the parity command in Notes three times and take the median of each of the three timings, 2 changelog, 3 the `docs.md` files, 4 checks.
**Notes:** facts that changed. `src/jxa/docs.md`: `formatProjects(of, ids, jxa)` formats projects in one in-app call, with `note` and `status` from JXA; `parentFolder` is always `null` because JXA never returned it; `review` and `collect` use the formatters; `collect` no longer uses `whose()`. `test/docs.md`: `commands/options/` tests `requireConfirm` only; `jxa/pins.test.ts` and `integration/completion-output.test.ts` are pins; the harness fakes `Project` and has the shared fixture builders; `helpers/env.ts` has `useTempShortIdCache` and `asTerminal`. `src/core/docs.md`: tests redirect the short-id cache only through `$OF_SHORT_ID_CACHE`. State each fact once and check it against the code. Say in one sentence next to the changelog table that the three new rows compare the base commit 79db694 with the current code. The table's caption says "three live runs", so the after value must be a median of three; the before values come from one run of the baseline, so say that too. Plain sentences, no em dashes. No version bump. The only command you may run against OmniFocus, from the worktree root, read-only: `bun /Users/max/github/omnifocus-cli/.claude/worktrees/superlite-halve-complexity-round-2/.superlite/scratch/parity.ts`.

## Review Focus

- Package pin, tests: app type library; categories encoding (key order, exact strings), state (separate registries, restored environment).
- Package bridge: app type library; categories encoding (ISO dates in whole seconds, `null` against missing), state (filter, `activeOnly` and `limit` order), deep (project membership of nested tasks).
- Package src: app type CLI; categories protocol (arguments of client calls), encoding (human text, completion scripts), state (short-id cache).
- Package docs: app type CLI; category protocol (no removed name in a document).
- Specific risks: a real folder name appears in `parentFolder`; a task without a project reads `Inbox` in `review`; `project list` sends its options in typed order; `inbox.process` moves the project after the props; a pruned test guarded something its covering test does not.

## Running-app checks

Run by a checker after every task is committed, from the worktree root.

- C1: run `bun .superlite/scratch/parity.ts`; reach: the command line, read-only; see: last result line `PARITY OK`, no `DIFF` line, `project-list-full` at most 3,500 ms, `project-list-count` at most 875 ms, `review` at most 656 ms.
- C2: run `bun run scripts/live-smoke.ts --confirm`; reach: the command line, the script creates and deletes its own project; see: exit 0 and `ok cleanup`.
- C3: run `bun run scripts/bench.ts --live`; reach: the command line, read-only; see: exit 0.

## Self-review

- Coverage: the three timings map to B1 and B2 and check C1, the line target to B3, S1 to S5 and X1 to X5, the pins to P1, the docs to D1.
- Line budget: the minimum cuts named in the tasks sum to about 1,100 lines (B3 30, S1 45, S2 65, S3 53, S4 12, S5 10, X1 100, X2 270, X3 150, X4 95 plus about 180 for the option tests and `parse.ts`, X5 90). The pins of P1 may add 180 and the read-count tests of B1 and B2 about 100. That gives about 11,620 lines, so the target is 11,700. Every minimum is a floor: a task finishes every cut its Notes name. The coordinator counts the lines after the last X task.
- Graph: no two tasks that can run at once share a file. `src/jxa/bridge.js` passes from B1 to B2 to B3, the harness from P1 to B1 to X5, `cli.test.ts` from S5 to X2, `output.test.ts` from S5 to X3, and `stats.ts`, `collect.ts` and `forecast.ts` from S1 to S3. The last task owns each file.
