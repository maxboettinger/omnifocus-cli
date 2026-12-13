# Halve complexity: omnifocus-cli refactor

**Goal:** Cut the repository to about half its tracked lines, make list commands at least five times faster, and add benchmarks and live checks, with no regression in the remaining CLI.
**Architecture:** Three layers stay: `src/commands` (Commander verbs), `src/core` (client, output, errors), `src/jxa/bridge.js` (one osascript call per command). The AI layer is removed. Commands become one file per noun. The bridge formats tasks inside OmniFocus in one call instead of about 35 Apple Events per task.
**Tech stack:** TypeScript on Bun, Commander 13, Biome (tabs, double quotes, semicolons, 100 columns), pre-ES6 JXA in `src/jxa/bridge.js`. Test command `bun test`.
**Spec:** this document, sections Design and Decisions.
**Detail:** contracts
**Wave0:** none
**Coverage:** compact
**Max chars:** 60000
**Pin:** test/integration/surface.test.ts, test/integration/__snapshots__/surface.test.ts.snap
**Read first:** CLAUDE.md

## Global constraints

- The CLI surface is frozen: command names, aliases, flags, help text, JSON on stdout, JSON on stderr, human text, exit codes. The only exception is the removal of `task breakdown` and `task why`.
- The JSON response shape of every remaining bridge op is frozen.
- Before DONE run `bun run check && bun run typecheck && bun test`. All three are green.
- Never run a command that talks to the OmniFocus app unless the task's Notes name the exact command. `--help`, `--version` and `completion` are always safe.
- No new dependency. No compatibility shim survives the plan.
- `src/jxa/bridge.js` is pre-ES6: `var`, `function`, `for` loops only. Script strings passed to `evaluateJavascript` run inside OmniFocus and may use ES6.
- An export of `src/core` that `src/commands` imports keeps its name and signature unless the task says otherwise.
- A task changes no file outside its Owns and Also-touches.
- Audit evidence with `path:line` is in `.superlite/research/audit-commands.md`, `audit-core.md`, `audit-bridge.md`, `audit-tests.md` and `audit-tooling.md`. Read the one your task names.
- Do not commit and do not push.

## Design

### What Max asked for

Remove slop and dead code, find performance wins and verify them, add high-signal tests and benchmarks from a real environment, keep a modular architecture, remove what is unnecessary including tests, CI and docs, and halve the complexity without regressions.

### Findings (2026-12-13, base 79db694)

- 21,724 tracked lines: `src` 8,362, `test` 8,299, `docs/superpowers` 3,782, the rest 1,281.
- Dead code is nearly absent. The cost is repetition: 44 verb files with repeated imports, mirrored types, 138 `try` blocks in the bridge.
- Measured against the real database (2,502 tasks): `task list` with 20 tasks takes 5.7 s, `task search` 13.6 s, `forecast` 5.7 s, and `task list --limit 200` fails with the 30 s timeout. A prototype that formats tasks by id inside OmniFocus takes 0.33 s for 20 tasks and 0.8 s for 200.
- Four behaviours have no test: the JSON shape of `task list`, piped output switching to JSON, candidates on stderr through `runAction`, and the op names the real client sends.

### Decisions

- Max: remove the AI verbs `task breakdown` and `task why` with their layer, prompts, tests and the `@openrouter/sdk` dependency.
- Max: one file per noun in `src/commands`.
- Max: a live write smoke test may create, change and delete a project named `of-selftest-<timestamp>`.
- Ruling: `docs/superpowers` plans and specs from September are deleted (because nothing references them and git keeps them; cost if wrong: one `git show`).
- Ruling: the per-module `docs.md` files stay, corrected and trimmed (because max-core requires one per module; cost if wrong: about 300 extra lines).
- Ruling: `unwrapBridgeResponse` stays at the call sites and client methods keep their signatures (because folding them changes the mock seam and the bridge parameters the pin records; cost if wrong: about 75 lines not saved).
- Ruling: `@openrouter/sdk` is not replaced by `fetch`, it goes with the AI layer.
- Ruling: no version bump and no release in this plan; `CHANGELOG.md` gets an `Unreleased` entry that names the breaking removal.
- Ruling: live checks are run by the coordinator, not by implementers, except where a task's Notes allow a read-only command.

### Target shape and what it removes

| Area | Today | Target | Removed |
|---|---|---|---|
| AI | `src/core/ai` (9 files), `src/prompts`, `ui/prompt.ts`, 2 verbs, 2 bridge ops | gone | the second injected seam, the `ai` parameter in every registrar |
| Commands | 44 verb files, `defineNoun`, alias literals | 7 noun files, inline `.alias()`, `ctx.emit` | `noun.ts`, 28 copies of the JSON branch, one-caller option helpers |
| Client | 38 hand-written methods with casts | one `call(op, params)` helper and a timeout table behind the same interface | 14 casts, 10 timeout literals |
| Types | mirrored option types | shared bases with `Pick` and `Omit` | about 80 lines of restated fields |
| Bridge | three task formatters, 4 copies of two lookups, 138 `try` blocks | one in-app task formatter, `safe` and `iso` helpers, one lookup each | about 35 Apple Events per task |
| Tests | 52 files, call-count and tautology tests | one surface pin, behaviour tests through `buildProgram` | tests that pin private APIs |
| Docs | 3,782 lines of old plans, stale `docs.md` | current `docs.md`, shorter README | restated rules |

## Coverage

| Category | State | Basis |
|---|---|---|
| Scope and success criteria | settled | Decisions above; success: pin green, live parity same, tracked lines near 11,000, `task list` under 1.5 s |
| Persistence and migration | n/a | no stored data changes; the short-id cache format stays |
| Interfaces and contracts | settled | CLI surface and bridge response shapes frozen (Global constraints); AI verbs removed by Max |
| Error handling and recovery | ruled | error text, stderr JSON and exit codes are part of the pin (T1) |
| Performance and limits | settled | measured baseline in Findings; targets in N1 |
| Testing strategy | settled | T1 pin, existing suites, hashed live parity, live write smoke (N2) |
| Compatibility | ruled | macOS and Bun only, as today; removal of AI verbs is a breaking change noted in CHANGELOG |
| Rollout | ruled | one PR; no release in this plan |
| Security and privacy | ruled | live checks print timings, counts and field names only, never task text |

## Main diagram

```mermaid
flowchart LR
  IDX["src/index.ts"] --> PRG["src/program.ts"]
  PRG --> CMD["src/commands: one file per noun"]
  CMD --> ACT["action.ts: runAction, ctx.emit"]
  CMD --> OUT["core/output.ts renderers"]
  CMD --> CLI["core/client.ts: call(op, params)"]
  CLI --> BR["core/bridge.ts: osascript"]
  BR --> JXA["jxa/bridge.js"]
  JXA --> OF["OmniFocus"]
  JXA --> FMT["formatTasks(ids): one in-app call"]
  FMT --> OF
```

## File structure

- `src/commands/{task,notification,project,tag,folder,inbox,bulk}.ts`: one noun each, every verb a function in it.
- `src/commands/{forecast,review,stats,collect,completion}.ts`: unchanged standalone commands.
- `src/commands/action.ts`: `runAction` with `ctx.emit`. `src/commands/options/`: shared flags that have two or more callers.
- `src/core/client.ts`: real client. `src/core/types.ts`: entity, option and result types. `src/core/output.ts`: renderers.
- `src/jxa/bridge.js`: ops, one task formatter, lookup helpers.
- `scripts/bench.ts`: benchmarks. `scripts/live-smoke.ts`: live write smoke test.
- `test/integration/surface.test.ts`: the pin.

## Task graph

```mermaid
flowchart LR
  T1[surface pin]
  T2[remove AI verbs]
  N1[bench script]
  N2[live smoke script]
  T3[tests through buildProgram]
  X1[tooling and CI]
  K1[client call helper]
  K2[types share bases]
  K3[output renderers]
  K4[core leftovers]
  C0[emit and noun entry files]
  C2[notification noun]
  C1[task noun]
  C3[project and folder nouns]
  C4[tag and bulk nouns]
  C5[inbox noun]
  C6[drop defineNoun and one-caller options]
  B1[in-app task formatter]
  B2[batch reads]
  B3[bridge helpers]
  D1[docs]
  %% taskgraph
  T1 --> T2
  T1 --> N1
  T1 --> N2
  T2 --> T3
  T2 --> X1
  N1 --> X1
  N2 --> X1
  T2 --> K1
  T2 --> K2
  T2 --> K3
  T3 --> K4
  T3 --> C0
  C0 --> C2
  C2 --> C1
  C1 --> C5
  C0 --> C3
  C0 --> C4
  C3 --> C6
  C4 --> C6
  C5 --> C6
  T2 --> B1
  N2 --> B1
  B1 --> B2
  B2 --> B3
  C6 --> D1
  B3 --> D1
  X1 --> D1
  K1 --> D1
  K2 --> D1
  K3 --> D1
  K4 --> D1
```

```mermaid
%% schedule
gantt
  title Predicted schedule (mm:ss)
  dateFormat X
  axisFormat %M:%S
  section lane 1
  T1 surface pin :t1, 0, 139s
  T2 remove AI verbs :t2, 139, 161s
  T3 tests through buildProgram :t3, 301, 210s
  K4 core leftovers :k4, 511, 225s
  C1 task noun :c1, 801, 146s
  C5 inbox noun :c5, 947, 117s
  C6 drop defineNoun and one-caller option :c6, 1064, 161s
  D1 docs :d1, 1225, 197s
  section lane 2
  N1 bench script :n1, 139, 120s
  B1 in-app task formatter :b1, 301, 202s
  B2 batch reads :b2, 503, 108s
  B3 bridge helpers :b3, 611, 120s
  section lane 3
  N2 live smoke script :n2, 139, 117s
  X1 tooling and CI :x1, 301, 160s
  C0 emit and noun entry files :c0, 511, 163s
  C3 project and folder nouns :c3, 674, 187s
  section lane 4
  K1 client call helper :k1, 301, 119s
  C4 tag and bulk nouns :c4, 674, 184s
  section lane 5
  K2 types share bases :k2, 301, 115s
  C2 notification noun :c2, 674, 127s
  section lane 6
  K3 output renderers :k3, 301, 115s
```

critical path: T1 → T2 → T3 → C0 → C2 → C1 → C5 → C6 → D1 (23.7 min) · peak width 6 · predicted build 23.7 min · predicted total ≈ 30.3 min

## Package pin

**Probe entry:** none (the CLI writes to the owner's live OmniFocus database and probes append fuzzed arguments)

### T1 surface pin · Complexity 5 · Est. context 45k

**Owns:** test/integration/surface.test.ts, test/integration/__snapshots__/surface.test.ts.snap
**Components:** 1
**LOC owned:** 260
**Tests:** fast
**Model:** sonnet
**Est. time:** 5 min (1 component, about 260 LOC, fast tests)
**Consumes:** buildProgram(client: OmniFocusClient) -> Command (existing) · createMockClient() -> OmniFocusClient (existing) · createClient() -> OmniFocusClient (existing) · withEnv, withStreamTTY, withStdin (existing, test/helpers/env.ts)
**Produces:** none (tests only)
**Review Focus:** protocol: every leaf command and every flag appears in a row; state: each test sets its own `OF_SHORT_ID_CACHE` temp file so snapshots do not depend on test order
**Test code (contracts):** one file, a local `run(argv, opts)` built on `buildProgram(createMockClient())` that captures `console.log`, `console.error` and `process.exit`, sets `NO_COLOR=1`, and does not import `test/helpers/run.ts`.

`COMMANDS` is a literal list of every leaf command path except `task breakdown` and `task why`: `task` add, list, show, update, complete, delete, search, tag, move; `task notification` list, add, update, delete, clear; `project` add, list, show, update, rename, delete; `tag` add, list, tasks, rename, delete; `folder` add, list; `inbox` list, add, process, process-many; `bulk` add, update, complete; `forecast`, `review`, `stats`, `collect`, `completion`. `INVOCATIONS` holds, per leaf command except `completion`, one row with only the required arguments and one row that sets every option of that command to a valid value (read them from its help); delete verbs and `task notification clear` carry `--confirm`; stdin verbs get a one-item JSON array through `withStdin`.

- `help text of every command is unchanged`: for each path in `COMMANDS`, plus the root and the nouns `project`, `tag`, `folder`, `inbox`, `bulk`, `task notification`, `helpInformation()` matches the snapshot.
- `noun and verb aliases are unchanged`: nouns `task|t`, `project|p`, `tag|g`, `folder|f`, `inbox|i`, `bulk|b`, `forecast|fc`; for each path in `COMMANDS` the alias list read from Commander equals a literal written in the test.
- `json mode: bridge call, stdout, stderr and exit code are unchanged`: each row of `INVOCATIONS` run with `--json`; the snapshot holds every mock client method called with its arguments, the stdout lines, the stderr lines and the exit code.
- `human mode: output text is unchanged`: the same rows with stdout and stderr as TTY; the snapshot holds stdout and stderr.
- `piped stdout switches to JSON without --json`: `task list` with stdout not a TTY; `JSON.parse(stdout)` equals `[MOCK_TASK]`.
- `shell completion output is unchanged`: `completion bash`, `completion zsh`, `completion fish` with every line that names `breakdown` or `why` filtered out before the snapshot.
- `ambiguity reaches stderr as JSON with candidates`: `getTask` resolves `{ ok: false, error: "Ambiguous", candidates: [{ id: "a", name: "A" }, { id: "b", name: "B" }] }`; `task show x --json` with stderr not a TTY gives one stderr line that parses to `{ ok: false, error: "Ambiguous", candidates: [...same two...] }` and exit code 1.
- `destructive verbs refuse without --confirm`: `task delete x`, `project delete x`, `tag delete x`, `task notification clear x`, each with `--json` and no `--confirm`: exit code 1 and the client method is not called.
- `real client sends the documented op for every method`: with `OF_BRIDGE_BIN` set to `test/fixtures/bridge-stub.ts`, call every method of `createClient()` except `getTaskContext` and `createTaskTree` with sample arguments; the snapshot holds `{ method, command }` where `command` is `JSON.parse(data.lastArg)`.

**Steps:** 1 write the file, 2 run `bun test test/integration/surface.test.ts` to record the snapshot, 3 run it again: PASS, 4 red proof, one at a time, reverting each with `git checkout -- <file>`: change the alias `c` of `task complete` to `x` in `src/commands/task/index.ts` (aliases test red), change the text `Renamed tag` in `src/commands/tag/rename.ts` (human test red), change the op string `task.list` in `src/core/client.ts` (client test red); report the three red lines as `Red run:`, 5 full check.
**Notes:** the snapshot is a characterisation of base 79db694; do not fix anything you find odd, report it. Use `successResponse` and `errorResponse` from `test/fixtures/mock-responses.ts`. Stderr TTY state is set per test with `withStreamTTY`.

## Package cut

**Probe entry:** none (the CLI writes to the owner's live OmniFocus database and probes append fuzzed arguments)

### T2 remove AI verbs · Complexity 5 · Est. context 60k

**Owns:** src/commands/task/breakdown.ts, src/commands/task/why.ts, src/core/ai/client.ts, src/core/ai/config.ts, src/core/ai/context.ts, src/core/ai/conversation.ts, src/core/ai/docs.md, src/core/ai/openrouter.ts, src/core/ai/plan.ts, src/core/ai/prompts.ts, src/core/ai/types.ts, src/prompts/breakdown.md, src/prompts/why.md, src/core/ui/prompt.ts, src/types.d.ts, src/index.ts, bun.lock, test/core/ai/client.test.ts, test/core/ai/config.test.ts, test/core/ai/context.test.ts, test/core/ai/openrouter.test.ts, test/core/ai/plan.test.ts, test/core/ai/prompts.test.ts, test/integration/ai.test.ts, test/fixtures/fake-ai.ts, test/fixtures/mock-client.ts, test/fixtures/mock-responses.ts, test/core/ui/prompt.test.ts, test/jxa/task-context.test.ts, test/jxa/task-create-tree.test.ts, test/preload.ts
**Also-touches:** src/program.ts, src/commands/noun.ts, src/commands/task/index.ts, src/core/client.ts, src/core/types.ts, src/core/output.ts, src/core/ui/progress.ts, src/jxa/bridge.js, package.json, test/helpers/run.ts, test/integration/program.test.ts, test/core/output.test.ts, test/core/ui/progress.test.ts, test/commands/noun.test.ts
**Components:** 2
**LOC owned:** 40
**Tests:** fast
**Model:** sonnet
**Est. time:** 4 min (2 components, about 40 LOC, fast tests)
**Consumes:** buildProgram(client: OmniFocusClient) -> Command (existing)
**Produces:** none (deletes the AI seam; `buildProgram` and every registrar take `(parent, client)` only)
**Review Focus:** protocol: `task breakdown` and `task why` are unknown commands; no other command changes
**Test code (contracts):**
- `surface pin is unchanged`: `bun test test/integration/surface.test.ts` passes and `git status --short test/integration/__snapshots__` prints nothing.
- `buildProgram takes one argument`: in `test/integration/program.test.ts`, `buildProgram.length` equals 1.
- `task has nine verbs and the notification noun`: the command names under `task` equal `add, list, show, update, complete, delete, search, tag, move, notification` in any order.
- `no AI code remains`: `grep -rniE "openrouter|AIClient|createAIClient|fake-ai|getTaskContext|createTaskTree|task\.context|task\.createTree|withSpinner|createPrompter|OF_AI_MODEL|OF_PROMPTS_DIR|OF_CONFIG_DIR" src test package.json bunfig.toml` prints nothing.
- `dependencies are commander and yocto-spinner`: `package.json` `dependencies` has exactly these two keys.

**Steps:** 1 delete the files, 2 remove the `ai` parameter from `Register`, `defineNoun`, `buildProgram`, `index.ts` and every registrar call, 3 remove the bridge ops `task.context` and `task.createTree` with the helpers only they use (`createTaskRecord` stays, `bulk.create` uses it), the client methods, their types, `outputPlanTree` with its helpers and tests, `withSpinner` with its tests, the mock client entries and fixtures, the AI lines in `test/preload.ts`, the SDK scan test and the fake AI in `test/helpers/run.ts`, 4 remove `@openrouter/sdk` from `package.json` and run `bun install`, 5 full check.
**Notes:** delete the `*.md` module declaration in `src/types.d.ts` when no `.md` import remains; delete the file when it is then empty. Remove nothing else you find unused; report it.

## Package tests

**Probe entry:** none (test-only package)

### T3 tests through buildProgram · Complexity 5 · Est. context 75k

**Owns:** test/helpers/run.ts, test/integration/cli.test.ts, test/integration/complete.test.ts, test/integration/move.test.ts, test/integration/completion.test.ts, test/integration/program.test.ts, test/integration/stdin.test.ts
**Components:** 2
**LOC owned:** 150
**Tests:** fast
**Model:** sonnet
**Est. time:** 5 min (2 components, about 150 LOC, fast tests)
**Consumes:** buildProgram(client: OmniFocusClient) -> Command (existing)
**Produces:** runCommand(argv: string[], client?: OmniFocusClient) -> Promise<RunResult> · runCommandWithStdin(argv: string[], stdinText: string, client?: OmniFocusClient) -> Promise<RunResult>
**Review Focus:** protocol: a removed test must be covered by a named surface pin test or be one of the listed kinds; state: short-id tests keep their own cache file
**Test code (contracts):**
- `no integration test imports a registrar`: `grep -rn "src/commands/" test/integration test/helpers` prints only lines that import `src/commands/completion.js`, plus `test/integration/surface.test.ts` lines if any.
- `integration files shrink by at least 600 lines`: `wc -l` over the seven owned files is at most 1,700 (2,300 before this task, measured after T2).
- every kept test passes; the full suite and the surface pin are green.

**Steps:** 1 change `runCommand` to build `buildProgram(client)` with `exitOverride()` on every command and drop the `setup` parameter, 2 update every call site, 3 remove tests of these kinds, citing `.superlite/research/audit-tests.md` for each group: tests that assert only that a client method was called or echo its arguments (the surface pin's json mode test records every call), per-verb short-id tests beyond one for a single reference and one for `task complete` with several, the four dispatch tests in `program.test.ts` folded into one table, tests that assert generated completion script text beyond the parity test, the test that passes `--confirm` and claims to test the guard, any use of `isProgressEnabled` (assert on stderr output instead), 4 full check.
**Notes:** keep every test of error paths, exit codes, stdin validation, variadic `task complete` results, `task move` positional handling, JSON mode without UI chrome and ambiguity candidates. When unsure whether the pin covers a test, keep it.

## Package tooling

**Probe entry:** none (scripts and CI configuration)

### N1 bench script · Complexity 4 · Est. context 40k

**Owns:** scripts/bench.ts
**Also-touches:** scripts/bench-baseline.json
**Components:** 1
**LOC owned:** 150
**Tests:** fast cmd=bun run scripts/bench.ts --no-build --runs 2 > /dev/null
**Model:** sonnet
**Est. time:** 4 min (1 component, about 150 LOC, fast tests)
**Consumes:** none (spawns `bun run src/index.ts`)
**Produces:** none (a command-line script)
**Review Focus:** encoding: JSON on stdout when piped, table on a TTY, progress on stderr; state: the baseline file changes only with `--update`
**Test code (contracts):**
- `bun run scripts/bench.ts --no-build --runs 2 | bun -e 'const r=JSON.parse(await Bun.stdin.text()); if(!(r.startMs>0 && r.payloadBytes>0 && r.stubRoundTripMs>0 && r.suiteMs>0)) process.exit(1)'` exits 0.
- with a baseline whose `startMs` is a third of the measured value, the script exits 1 and names `startMs` on stderr; with `--update` it exits 0 and rewrites the file.

**Steps:** 1 write the script, 2 run it without `--live`, 3 run `bun run scripts/bench.ts --live --update` once to record the baseline of the current code, 4 full check.
**Notes:** metrics, each a median: `startMs` (`bun run src/index.ts --version`, default 20 runs, `--runs N`), `binaryMs` and `binaryMb` (build with `bun build --compile src/index.ts --outfile <temp dir>/of`, then `--version`; skipped by `--no-build`; remove the temp dir), `payloadBytes` (size of `src/jxa/bridge.js`), `stubRoundTripMs` (`OF_BRIDGE_BIN=test/fixtures/bridge-stub.ts bun run src/index.ts stats --json`), `suiteMs` (`bun test` once). With `--live`, three runs each of `task list`, `task list --limit 200`, `task search a`, `inbox list`, `forecast`, `project list`, `stats`, all with `--json`, recorded as `live.<name>.ms` and `live.<name>.items`; a failed command records `ms: null` and its exit code. The script never prints or stores command output, only times, counts and exit codes. Budgets are ratios against `scripts/bench-baseline.json`: `startMs` 1.5, `binaryMb` 1.1, `payloadBytes` 1.1, `stubRoundTripMs` 1.5, each live `ms` 2.0; no absolute limits. `--live` is the only mode that talks to OmniFocus and every live command is read-only; you may run step 3 exactly as written.

### N2 live smoke script · Complexity 5 · Est. context 40k

**Owns:** scripts/live-smoke.ts
**Components:** 1
**LOC owned:** 130
**Tests:** fast cmd=bun run scripts/live-smoke.ts; test $? -eq 2
**Model:** sonnet
**Est. time:** 4 min (1 component, about 130 LOC, fast tests)
**Consumes:** none (spawns `bun run src/index.ts`)
**Produces:** none (a command-line script)
**Review Focus:** state: cleanup runs after any failed step; protocol: every reference is an id the script created, never a name
**Test code (contracts):**
- without `--confirm` the script prints the steps it would run on stderr, talks to nothing and exits 2.
- with `--confirm` (run by the coordinator only) every step prints `ok <step> <ms>` or `FAIL <step> <reason>` on stderr, a JSON summary `{ ok, steps: [{ name, ok, ms }] }` goes to stdout, and the exit code is 0 only when all steps and the cleanup passed.

**Steps:** 1 write the script, 2 run it without `--confirm`: exit 2, 3 full check.
**Notes:** Max approved writes limited to one project named `of-selftest-<epoch seconds>`. Do NOT run the script with `--confirm`; the coordinator does. Steps, each through the real CLI with `--json` and argv arrays (no shell): create the project and keep its id; `task add` into it with a due date of 2030-01-02, a flag, a note and an estimate; `task show --id` and check those fields; `task update --id` changing name, due date to 2030-01-03, `--unflag` and `--note-append`; show and check; add a subtask with `--parent-id` and check `childCount` is 1 on the parent; `task move --id` to 2030-02-01 and check; `task search` for the unique task name and check the id is in the result; `task complete --id` on the subtask and check `completed`; `task delete --id --confirm` on the subtask and check `task show --id` exits 1. Cleanup in `finally`: read the project by id, assert its name starts with `of-selftest-`, `project delete --id --confirm`, then check `project show --id` exits 1. Read the exact flag names from each command's `--help`. Compare dates by local calendar day.

### X1 tooling and CI · Complexity 3 · Est. context 30k

**Owns:** package.json, tsconfig.json, .github/workflows/ci.yml, .github/workflows/release.yml
**Components:** 2
**LOC owned:** 30
**Tests:** fast cmd=bun run verify
**Model:** sonnet
**Est. time:** 3 min (2 components, about 30 LOC, fast tests)
**Consumes:** none (configuration)
**Produces:** none (configuration)
**Review Focus:** protocol: the release workflow keeps its three jobs, its tag check and every publish step
**Test code (contracts):**
- `bun run verify` runs `bun run check && bun run typecheck && bun test` and exits 0.
- `bun run check` and `bun run typecheck` cover `scripts/*.ts` (`tsconfig.json` `include` and the Biome paths name `scripts/`).
- `package.json` scripts hold `bench` (`bun run scripts/bench.ts`) and `test:live` (`bun run scripts/live-smoke.ts`), and no `lint`.
- both workflows call `bun run verify` where they ran check, typecheck and test as three steps.

**Steps:** 1 edit the four files, 2 remove the `tsconfig.json` options that only matter when emitting (`declaration`, `declarationMap`, `sourceMap`, `outDir`), 3 `bun run verify`, 4 fix any Biome or type finding in `scripts/*.ts` by reporting it (those files belong to N1 and N2; a finding there is a concern, not your edit).
**Notes:** leave `scripts/*.sh`, the build step, the npm and Homebrew jobs and `bun-version` as they are.

## Package core

**Probe entry:** none (library code behind the CLI, which writes to the live database)

### K1 client call helper · Complexity 4 · Est. context 40k

**Owns:** src/core/client.ts, test/core/client.test.ts
**Components:** 1
**LOC owned:** 140
**Tests:** fast
**Model:** sonnet
**Est. time:** 4 min (1 component, about 140 LOC, fast tests)
**Consumes:** executeBridge(command: BridgeCommand, options?: object) -> Promise<BridgeResponse> (existing)
**Produces:** timeoutFor(op: string) -> number
**Review Focus:** protocol: every method sends the same op and params as before (surface pin test `real client sends the documented op for every method`)
**Test code (contracts):**
- `timeoutFor`: `timeoutFor("bulk.create")` is 120000, `timeoutFor("forecast")` is 60000, `timeoutFor("stats")` is 60000, `timeoutFor("task.list")` is 30000; every op keeps the timeout it has in the file today.
- surface pin unchanged.

**Steps:** 1 add `call<T>(op, params?)` that looks the timeout up in one table and removes the `as unknown as Record<string, unknown>` casts, 2 turn every method into a one-line call, 3 remove tests in `test/core/client.test.ts` that duplicate `test/core/errors.test.ts` or `test/core/bridge.test.ts` (the `-1743` mapping is tested three times; keep the one in `errors.test.ts`), 4 full check.
**Notes:** `OmniFocusClient`, `createClient` and `unwrapBridgeResponse` keep their signatures. `client.ts` ends at or below 150 lines.

### K2 types share bases · Complexity 4 · Est. context 45k

**Owns:** src/core/types.ts
**Components:** 1
**LOC owned:** 120
**Tests:** fast cmd=bun run typecheck && bun test
**Model:** sonnet
**Est. time:** 4 min (1 component, about 120 LOC, fast tests)
**Consumes:** none
**Produces:** none (every exported type keeps its name and accepts the same values)
**Review Focus:** state: no type becomes wider or narrower; `bun run typecheck` passes without touching another file
**Test code (contracts):**
- `bun run typecheck` passes with `src/core/types.ts` as the only changed file.
- `wc -l src/core/types.ts` is at most 590 (measured after T2).

**Steps:** 1 apply section 2 of `.superlite/research/audit-core.md`: a `TaskRefOptions` base for the `{ query?, id? }` pair, one `TaskFields` base for `TaskUpdateOptions`, `BulkUpdateInput` and `InboxProcessOptions`, `BulkCreateInput` from `TaskCreateOptions`, named `NotificationResult` and `DeleteResult`, `Pick` for `OFProjectCompact` and `TaskContextSibling` if it still exists, 2 typecheck, 3 full check.
**Notes:** keep doc comments that state a rule; drop comments that restate the field name.

### K3 output renderers · Complexity 5 · Est. context 55k

**Owns:** src/core/output.ts, test/core/output.test.ts
**Components:** 1
**LOC owned:** 120
**Tests:** fast
**Model:** sonnet
**Est. time:** 4 min (1 component, about 120 LOC, fast tests)
**Consumes:** none
**Produces:** none (every export that `src/commands` imports keeps its name, signature and output text)
**Review Focus:** encoding: human text byte-identical (surface pin test `human mode: output text is unchanged`)
**Test code (contracts):**
- surface pin unchanged.
- `test/core/output.test.ts` loses the test that asserts `["human","json"]` contains the format and tests that repeat a surface pin row; every removed test is named in the report.

**Steps:** 1 one list skeleton for the four list renderers (JSON branch, empty text, count footer), 2 a plural helper and a field helper where the same expression repeats three times or more, 3 inline `formatNotificationKind` if it only returns its argument, 4 share the stdout and stderr capture helper inside the test file, 5 full check.
**Notes:** see rows 4 and 7 and section 4 of `.superlite/research/audit-core.md`. Do not move renderers between files.

### K4 core leftovers · Complexity 4 · Est. context 50k

**Owns:** src/core/errors.ts, src/core/bridge.ts, src/core/stdin.ts, src/core/short-ids.ts, src/core/ui/progress.ts, src/core/ui/colors.ts, test/core/errors.test.ts, test/core/bridge.test.ts, test/core/stdin.test.ts, test/core/short-ids.test.ts, test/core/ui/progress.test.ts, test/core/ui/colors.test.ts
**Components:** 3
**LOC owned:** 60
**Tests:** fast
**Model:** sonnet
**Est. time:** 4 min (3 components, about 60 LOC, fast tests)
**Consumes:** none
**Produces:** none (exports used by `src/commands` or `src/program.ts` keep name and signature)
**Review Focus:** state: the spinner still shows only in human mode on an interactive stderr (`test/integration/program.test.ts`)
**Test code (contracts):**
- `no export of the owned files is used only by tests`: for each export of the six owned source files, `grep -rn` finds a user under `src/`; exports with test-only users are removed with their tests (`isProgressEnabled`, `blue`, `JXAExecutionError.stderr`, `lookupShortId` as an export, `readStdin` as an export).
- surface pin and full suite green.

**Steps:** 1 remove the listed dead members, 2 in `progress.ts` drop `ProgressStream` and `ProgressOptions` when one caller shape remains, 3 in `test/core/errors.test.ts` remove tests that only assert a class's own constructor fields, 4 full check.
**Notes:** sections 1, 5, 7 and 9 of `.superlite/research/audit-core.md`. `CLIError.exitCode` stays. Error classes stay.

## Package commands

**Probe entry:** none (the CLI writes to the owner's live OmniFocus database and probes append fuzzed arguments)

### C0 emit and noun entry files · Complexity 4 · Est. context 35k

**Owns:** src/commands/action.ts, src/program.ts
**Also-touches:** src/commands/task.ts, src/commands/notification.ts, src/commands/project.ts, src/commands/tag.ts, src/commands/folder.ts, src/commands/inbox.ts, src/commands/bulk.ts, src/commands/task/index.ts, src/commands/inbox/index.ts
**Components:** 2
**LOC owned:** 50
**Tests:** fast
**Model:** sonnet
**Est. time:** 3 min (2 components, about 50 LOC, fast tests)
**Consumes:** outputJson(data: unknown) -> void (existing)
**Produces:** ActionContext.emit(data: T, human: (data: T) => void) -> void · registerTaskCommands(parent: Command, client: OmniFocusClient) -> void · registerTaskAdd(parent: Command, client: OmniFocusClient) -> void · registerNotificationCommands(parent: Command, client: OmniFocusClient) -> void · registerProjectCommands(parent: Command, client: OmniFocusClient) -> void · registerTagCommands(parent: Command, client: OmniFocusClient) -> void · registerFolderCommands(parent: Command, client: OmniFocusClient) -> void · registerInboxCommands(parent: Command, client: OmniFocusClient) -> void · registerBulkCommands(parent: Command, client: OmniFocusClient) -> void
**Review Focus:** encoding: `emit` prints exactly what `outputJson(data)` printed in JSON mode and calls `human(data)` otherwise
**Test code (contracts):**
- surface pin unchanged.
- `src/program.ts` imports the seven nouns from `./commands/<noun>.js`.

**Steps:** 1 `runAction`: add `emit` to the context, drop the unread `cmd` field and the redundant `opts.json ||`, 2 create the seven entry files as re-exports of today's registrars (`task.ts` also exports `registerTaskAdd`, today `registerAddCommand` in `task/add.ts`; `notification.ts` re-exports the registrar of `task/notification/index.ts`), 3 point `program.ts`, `task/index.ts` (notification) and `inbox/index.ts` (task add) at the entry files, 4 full check.
**Notes:** the re-export files are replaced by the real noun files in C1 to C5. `src/index.ts` is not yours.

### C2 notification noun · Complexity 4 · Est. context 45k

**Owns:** src/commands/notification.ts, src/commands/task/notification/index.ts, src/commands/task/notification/add.ts, src/commands/task/notification/clear.ts, src/commands/task/notification/delete.ts, src/commands/task/notification/list.ts, src/commands/task/notification/update.ts
**Also-touches:** src/commands/task/index.ts
**Components:** 1
**LOC owned:** 190
**Tests:** fast
**Model:** sonnet
**Est. time:** 5 min (1 component, about 190 LOC, fast tests)
**Consumes:** ActionContext.emit(data: T, human: (data: T) => void) -> void (C0)
**Produces:** registerNotificationCommands(parent: Command, client: OmniFocusClient) -> void
**Review Focus:** protocol: every flag, default and help string of the five verbs is unchanged
**Test code (contracts):**
- surface pin unchanged; `ls src/commands/task/notification` fails (directory gone).

**Steps:** 1 write `notification.ts` with the five verbs as functions and `parent.command("notification").alias("n")`, verb aliases inline with `.alias()`, 2 remove `notification: "n"` from the `verbAliases` of `task/index.ts`, 3 delete the directory, 4 full check.
**Notes:** rules for every noun file (C1 to C5): no `defineNoun`; `ctx.emit` instead of the `if (ctx.format === "json")` block; `.option("--confirm", <same help text>)` instead of `confirmOption`; `resolveTaskRef` directly instead of `readTaskRef`; pass list options through instead of `readListQuery`; keep `taskRefArgument`, `taskEditOptions`, `readTaskEdits`, `listQueryOptions`, `limitOption`, `requireConfirm`; keep every `unwrapBridgeResponse` call and every client call's arguments exactly.

### C1 task noun · Complexity 6 · Est. context 60k

**Owns:** src/commands/task.ts, src/commands/task/index.ts, src/commands/task/add.ts, src/commands/task/list.ts, src/commands/task/show.ts, src/commands/task/update.ts, src/commands/task/complete.ts, src/commands/task/delete.ts, src/commands/task/search.ts, src/commands/task/tag.ts, src/commands/task/move.ts
**Components:** 1
**LOC owned:** 300
**Tests:** fast
**Model:** sonnet
**Est. time:** 6 min (1 component, about 300 LOC, fast tests)
**Consumes:** ActionContext.emit(data: T, human: (data: T) => void) -> void (C0) · registerNotificationCommands(parent: Command, client: OmniFocusClient) -> void (C2)
**Produces:** registerTaskCommands(parent: Command, client: OmniFocusClient) -> void · registerTaskAdd(parent: Command, client: OmniFocusClient) -> void
**Review Focus:** protocol: nine verbs with unchanged flags and aliases `a l s u c d f g m`; state: `task complete` with several references still emits the results array and exit code 1 on any failure
**Test code (contracts):**
- surface pin unchanged; `ls src/commands/task` fails (directory gone).

**Steps:** 1 write `task.ts` by the C2 rules, the create flags and their reader inlined in `registerTaskAdd` (which sets `.alias("a")` itself, so `inbox add` keeps it), 2 delete the directory, 3 full check.
**Notes:** read the alias letters from `task/index.ts` before deleting it; the pin has the truth.

### C3 project and folder nouns · Complexity 4 · Est. context 45k

**Owns:** src/commands/project.ts, src/commands/folder.ts, src/commands/project/index.ts, src/commands/project/add.ts, src/commands/project/delete.ts, src/commands/project/list.ts, src/commands/project/rename.ts, src/commands/project/show.ts, src/commands/project/update.ts, src/commands/folder/index.ts, src/commands/folder/add.ts, src/commands/folder/list.ts
**Components:** 2
**LOC owned:** 190
**Tests:** fast
**Model:** sonnet
**Est. time:** 5 min (2 components, about 190 LOC, fast tests)
**Consumes:** ActionContext.emit(data: T, human: (data: T) => void) -> void (C0)
**Produces:** registerProjectCommands(parent: Command, client: OmniFocusClient) -> void · registerFolderCommands(parent: Command, client: OmniFocusClient) -> void
**Review Focus:** protocol: flags, defaults and aliases of eight verbs unchanged
**Test code (contracts):**
- surface pin unchanged; `ls src/commands/project src/commands/folder` fails (directories gone).

**Steps:** 1 write both files by the C2 rules, 2 delete both directories, 3 full check.
**Notes:** none beyond the C2 rules.

### C4 tag and bulk nouns · Complexity 4 · Est. context 45k

**Owns:** src/commands/tag.ts, src/commands/bulk.ts, src/commands/tag/index.ts, src/commands/tag/add.ts, src/commands/tag/delete.ts, src/commands/tag/list.ts, src/commands/tag/rename.ts, src/commands/tag/tasks.ts, src/commands/bulk/index.ts, src/commands/bulk/add.ts, src/commands/bulk/update.ts, src/commands/bulk/complete.ts
**Components:** 2
**LOC owned:** 170
**Tests:** fast
**Model:** sonnet
**Est. time:** 5 min (2 components, about 170 LOC, fast tests)
**Consumes:** ActionContext.emit(data: T, human: (data: T) => void) -> void (C0)
**Produces:** registerTagCommands(parent: Command, client: OmniFocusClient) -> void · registerBulkCommands(parent: Command, client: OmniFocusClient) -> void
**Review Focus:** file: stdin validation errors unchanged; protocol: `bulk add` exits 1 on failed or partial items, `bulk update` and `bulk complete` on failed items only
**Test code (contracts):**
- surface pin and `test/integration/stdin.test.ts` green without edits; `ls src/commands/tag src/commands/bulk` fails.

**Steps:** 1 write `tag.ts` by the C2 rules, 2 write `bulk.ts` as one table of three verbs (name, alias, example, item label, validator, client call, title, exit rule) and one loop; `complete` keeps `--incomplete` and its title, 3 delete both directories, 4 full check.
**Notes:** finding 4 of `.superlite/research/audit-commands.md`.

### C5 inbox noun · Complexity 4 · Est. context 40k

**Owns:** src/commands/inbox.ts, src/commands/inbox/index.ts, src/commands/inbox/list.ts, src/commands/inbox/process.ts, src/commands/inbox/process-many.ts
**Components:** 1
**LOC owned:** 130
**Tests:** fast
**Model:** sonnet
**Est. time:** 4 min (1 component, about 130 LOC, fast tests)
**Consumes:** ActionContext.emit(data: T, human: (data: T) => void) -> void (C0) · registerTaskAdd(parent: Command, client: OmniFocusClient) -> void (C1)
**Produces:** registerInboxCommands(parent: Command, client: OmniFocusClient) -> void
**Review Focus:** file: `process-many` still reports a bad item as a per-item failure instead of aborting; protocol: `inbox process --delete` needs `--confirm`
**Test code (contracts):**
- surface pin and `test/integration/stdin.test.ts` green without edits; `ls src/commands/inbox` fails.

**Steps:** 1 write `inbox.ts` by the C2 rules, mounting `registerTaskAdd` for `inbox add`, 2 delete the directory, 3 full check.
**Notes:** `process-many` has no alias.

### C6 drop defineNoun and one-caller options · Complexity 3 · Est. context 35k

**Owns:** src/commands/noun.ts, src/commands/options/common.ts, src/commands/options/refs.ts, src/commands/options/task-fields.ts, test/commands/noun.test.ts, test/commands/options/common.test.ts, test/commands/options/refs.test.ts, test/commands/options/task-fields.test.ts, test/helpers/parse.ts
**Components:** 2
**LOC owned:** 40
**Tests:** fast
**Model:** sonnet
**Est. time:** 3 min (2 components, about 40 LOC, fast tests)
**Consumes:** none
**Produces:** none (deletes helpers without callers)
**Review Focus:** protocol: no flag disappears (surface pin help test)
**Test code (contracts):**
- `grep -rn "defineNoun\|verbAliases\|confirmOption\|readListQuery\|readTaskRef\|taskCreateOptions\|readTaskCreate" src test` prints nothing.
- every export left in `src/commands/options/` has a user under `src/commands/`; its remaining tests assert parsed option values, not helper internals.

**Steps:** 1 delete `noun.ts` and `test/commands/noun.test.ts`, 2 delete option helpers that have no caller left under `src/` and their tests, 3 delete `test/helpers/parse.ts` when no test imports it, 4 full check.
**Notes:** when a listed helper still has a caller in a noun file, report it as a concern; do not edit the noun file.

## Package bridge

**Probe entry:** none (the bridge writes to the owner's live OmniFocus database)

### B1 in-app task formatter · Complexity 8 · Est. context 75k

**Owns:** test/jxa/format-tasks.test.ts, test/jxa/task-list.test.ts, test/jxa/task-search.test.ts, test/jxa/tag.test.ts, test/jxa/forecast.test.ts, test/jxa/task-create.test.ts, test/jxa/task-complete.test.ts, test/jxa/task-update-dates.test.ts, test/jxa/inbox-process.test.ts, test/jxa/stdin-command.test.ts
**Also-touches:** src/jxa/bridge.js, test/jxa/bridge-harness.ts
**Components:** 2
**LOC owned:** 220
**Tests:** fast
**Model:** opus
**Est. time:** 6 min (2 components, about 220 LOC, fast tests)
**Detail:** full
**Consumes:** none
**Produces:** none (internal to `src/jxa/bridge.js`: `formatTasks(of, ids)` returns one object per id, in order)
**Review Focus:** encoding: dates as ISO strings or `null`, `note` as `""` when empty, `project` as `"Inbox"` for inbox tasks; deep: a subtask's `parentTask` and a parent's `childCount`; state: a completed task, a dropped task, a task in a dropped project and a repeating task each format as before
**Test code (contracts):** new file `test/jxa/format-tasks.test.ts`
- `task.list formats all returned tasks with one evaluateJavascript call`: harness with 5 tasks, `task.list` with `limit: 5`; the harness counts 1 `evaluateJavascript` call for formatting and 0 per-task property reads of `name`, `note`, `dueDate`.
- `a formatted task has the same 27 keys in the same order as before`: keys equal `name, id, note, dueDate, deferDate, plannedDate, effectiveDueDate, effectiveDeferDate, effectivePlannedDate, flagged, effectiveFlagged, estimatedMinutes, completed, dropped, effectivelyCompleted, effectivelyDropped, completionDate, creationDate, modificationDate, sequential, inInbox, blocked, project, parentTask, tags, repetitionRule, childCount`.
- `values per task kind`: for six fixture tasks (active with due date and two tags, completed, dropped, inside a dropped project, repeating with a fixed rule, inbox task with a subtask) the formatted object equals an expected literal written by hand in the test.
- `forecast and inbox list keep their reduced shapes`: the key lists of a forecast item and of an inbox row equal the key lists they have today (read them from `bridge.js` before the change and write them as literals).
- existing `test/jxa` tests stay green; a test that asserts a count of per-task stub calls is rewritten to assert the result it protects.

**Steps:** 1 failing tests, 2 extend the harness so `evaluateJavascript(script)` runs the script against fake Omni Automation globals (`Task.byIdentifier`, `Task.Status`, `Task.RepetitionMethod`) built from the same fixture tasks, 3 implement `formatTasks(of, ids)` as one script string and use it in every op that calls `formatTask` in a loop (`task.list`, `task.search`, `tag.tasks`, `task.get`, results of create, update, complete, bulk ops) and for `forecast` and `inbox` rows by picking their keys from the full object, 4 delete `formatTask`, `fmtIdx` and the inbox row builder, 5 live parity with the command in Notes until it prints `PARITY OK`, 6 full check.
**Notes:** measured on the real database: 20 tasks take 5.7 s today and 0.16 s formatted in-app by id; `flattenedTasks` inside OmniFocus costs 1.7 s, so select ids with the existing batch reads in JXA and pass only ids into the script (`Task.byIdentifier(id)`). Property map, JXA today to Omni Automation: `id()` is `t.id.primaryKey`; dates are `t.dueDate`, `t.deferDate`, `t.plannedDate`, `t.effectiveDueDate`, `t.effectiveDeferDate`, `t.effectivePlannedDate`, `t.completionDate`, `t.added` (creationDate), `t.modified` (modificationDate); `flagged`, `effectiveFlagged`, `completed`, `sequential`, `inInbox`, `estimatedMinutes`, `note` have the same names; `containingProject()` is `t.containingProject`; `parentTask()` is `t.parent`; `tags()` is `t.tags`; `tasks().length` is `t.children.length`; `repetitionRule()` is `t.repetitionRule` with `ruleString` for `recurrenceString()`. Unverified and decided by parity: `dropped` (candidate `t.dropDate !== null`), `effectivelyDropped` (candidate `t.effectiveDropDate !== null`), `effectivelyCompleted` (candidate `t.effectiveCompletedDate !== null`), `blocked` (candidate `t.taskStatus === Task.Status.Blocked`), the strings of `repetitionRule.method`, and `parentTask` for a top-level task of a project. When a field has no in-app equivalent, read that one field per task through JXA and say so in the report. A property that does not exist in-app yields `undefined`, so check each candidate exists. Allowed live command, read-only, prints field names, counts and timings only: `bun /Users/max/github/omnifocus-cli/.claude/worktrees/superlite-refactor-halve-complexity/.superlite/scratch/parity.ts` run from your working folder; it exits 0 with `PARITY OK`. Run no other command against OmniFocus.

### B2 batch reads · Complexity 5 · Est. context 55k

**Owns:** test/jxa/bridge-harness.ts, test/jxa/project.test.ts, test/jxa/stats.test.ts, test/jxa/review.test.ts
**Also-touches:** src/jxa/bridge.js
**Components:** 1
**LOC owned:** 80
**Tests:** fast
**Model:** sonnet
**Est. time:** 4 min (1 component, about 80 LOC, fast tests)
**Consumes:** none
**Produces:** none (internal to `src/jxa/bridge.js`)
**Review Focus:** state: list order and filters (`--status`, `--folder`, `--search`, `--active-only`, `--count`, `--full`) give the same rows; encoding: default list mode still returns plain names
**Test code (contracts):**
- `project.list reads names with one batch call`: harness with 4 projects; default `project.list` makes 1 call of `flattenedProjects.name()` and 0 per-project `name()` calls; the result equals the four names in order.
- `stats reads project status with one batch call`: same shape for `status()`.
- `tag.list and folder.list read names with one batch call each`.
- existing `test/jxa` tests stay green; a test that asserts a per-item stub call count is rewritten to assert the result.

**Steps:** 1 failing tests, 2 batch `name()` and `status()` in `project.list`, `folder.list`, `tag.list`, `stats`, `findTag`, `findExistingProject`, 3 merge `ensureNotificationApiAvailable` into the script that follows it, 4 one scan instead of two in `tag.rename` and `tag.delete`, 5 live parity with `bun /Users/max/github/omnifocus-cli/.claude/worktrees/superlite-refactor-halve-complexity/.superlite/scratch/parity.ts` until `PARITY OK`, 6 full check.
**Notes:** Part B of `.superlite/research/audit-bridge.md`. The parity command is the only one you may run against OmniFocus.

### B3 bridge helpers · Complexity 5 · Est. context 65k

**Owns:** src/jxa/bridge.js
**Components:** 1
**LOC owned:** 150
**Tests:** fast
**Model:** sonnet
**Est. time:** 5 min (1 component, about 150 LOC, fast tests)
**Consumes:** none
**Produces:** none (internal to `src/jxa/bridge.js`)
**Review Focus:** state: every catch keeps its fallback value; encoding: error strings and change strings (`"uncompleted"`, `"marked incomplete"`, `"moved to ..."`) unchanged
**Test code (contracts):**
- every `test/jxa` test and the surface pin stay green without edits.
- `wc -l src/jxa/bridge.js` is at most 1,400.

**Steps:** 1 `safe(fn, fallback)` and `iso(date)` replace the repeated try/catch and date expressions, 2 `findTaskFromParams` replaces the four copies of the id-or-query lookup (`task.update`, `task.complete`, `task.delete`, `task.applyTag`), 3 one `findProject(doc, p)` for the four project ops, 4 `failFrom(r)`, `markDone(task, incomplete)`, `appendNote`, `findFolderLike`, 5 one shared notification serialiser string, 6 live parity with `bun /Users/max/github/omnifocus-cli/.claude/worktrees/superlite-refactor-halve-complexity/.superlite/scratch/parity.ts` until `PARITY OK`, 7 full check.
**Notes:** Part A of `.superlite/research/audit-bridge.md`, rows 1 and 3 to 10; row 2 is done by B1; skip row 5 (the change strings differ). The parity command is the only one you may run against OmniFocus; it covers reads only, so change write paths mechanically.

## Package docs

**Probe entry:** none (documentation)

### D1 docs · Complexity 4 · Est. context 60k

**Owns:** README.md, CLAUDE.md, CHANGELOG.md, docs.md, src/commands/docs.md, src/core/docs.md, src/core/ui/docs.md, src/jxa/docs.md, test/docs.md, docs/superpowers/plans/2026-09-02-command-surface-consolidation.md, docs/superpowers/plans/2026-09-03-ai-features.md, docs/superpowers/specs/2026-09-02-command-surface-consolidation-design.md, docs/superpowers/specs/2026-09-03-ai-features-design.md, scripts/bench-baseline.json
**Components:** 2
**LOC owned:** 250
**Tests:** fast cmd=test -z "$(grep -rliE 'openrouter|defineNoun|verbAliases|task breakdown|task why|createAIClient' README.md CLAUDE.md docs.md src/commands/docs.md src/core/docs.md src/core/ui/docs.md src/jxa/docs.md test/docs.md)"
**Model:** sonnet
**Est. time:** 6 min (2 components, about 250 LOC, fast tests)
**Consumes:** none
**Produces:** none (documentation)
**Review Focus:** protocol: every command and flag the README shows exists in `--help`; no doc names a removed file, function or command
**Test code (contracts):**
- the `cmd=` check above prints nothing.
- `wc -l README.md` is at most 440; the six `docs.md` files total at most 300 lines; the four September files are deleted.
- `CHANGELOG.md` has an `Unreleased` section with `Removed` (the AI verbs `task breakdown` and `task why`, marked breaking), `Changed` (list commands format tasks inside OmniFocus, with the before and after medians from `scripts/bench-baseline.json`) and `Added` (`bun run bench`, `bun run test:live`).

**Steps:** 1 run `bun run scripts/bench.ts --live --update` and keep the old live medians from `git show HEAD:scripts/bench-baseline.json` for the changelog, 2 delete the four September files, 3 rewrite the architecture sections of `CLAUDE.md` and the `docs.md` files to the code as it is now (noun files, `ctx.emit`, `call` helper, in-app formatter, no AI layer, `bench` and `test:live`), each fact once, 4 README: remove the AI sections, add the flags the README never mentions (`--newest-first`, `--repeat-method`, `--parallel`, `--note-append`, `--remove-tag`, `--unflag`, `--estimate`, `--dry-run`, `--include-flagged`, `--include-available`, `--full`, `--active-only`) in the tables where their commands are, 5 changelog, 6 the `cmd=` check.
**Notes:** write plain sentences, no em dashes, sentence-case headings. Check every claim against the code before writing it. No version bump.

## Review Focus

- Package pin, cut, tests, commands, core, tooling, docs: app type CLI; categories protocol (commands and flags), encoding (JSON on stdout and stderr), state (short-id cache), file (stdin JSON).
- Package bridge: app type library; categories deep (nested subtasks), encoding (dates as ISO strings, `null` against missing), state (date read-back after writes).
- Specific risks: a flag silently dropped during the move to noun files; human text changed by a renderer merge; a field of a task changing type or value when the in-app formatter replaces per-property reads (`dropped`, `blocked`, `effectivelyCompleted`, `repetitionRule.method`, `parentTask`); a completed or dropped task formatted differently from an active one.
