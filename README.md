# omnifocus-cli (`of`)

A TypeScript CLI for managing OmniFocus from the terminal. Built on Bun + Commander.js, backed by a unified JXA bridge for all Apple Event communication.

> This is an unofficial, community project and is not affiliated with or endorsed by
> [The Omni Group](https://www.omnigroup.com/). OmniFocus is a trademark of The Omni Group.

## Requirements

- macOS (uses Apple Events via `osascript`). On other platforms the CLI exits with a clear error
- [Bun](https://bun.sh/) >= 1.0
- OmniFocus installed and running

### First run: Automation permission

The first command that talks to OmniFocus triggers a macOS prompt asking to allow your
terminal to control OmniFocus. If you decline (or the prompt never appeared), commands fail
with guidance to fix it: open **System Settings → Privacy & Security → Automation**, find
your terminal app, and enable **OmniFocus**.

## Installation

### Homebrew (recommended)

```bash
brew install maxboettinger/tap/omnifocus-cli
```

This installs `of` together with bash, zsh and fish completions. Homebrew 6 asks you to
trust a third-party tap once; if the install refuses to load the formula, run
`brew trust maxboettinger/tap` and retry.

### Prebuilt binary

Each [GitHub release](https://github.com/maxboettinger/omnifocus-cli/releases) ships a
standalone `of` binary for Apple Silicon and Intel Macs. No Bun required.

```bash
curl -fsSL https://github.com/maxboettinger/omnifocus-cli/releases/latest/download/of-darwin-arm64.tar.gz | tar -xz
xattr -d com.apple.quarantine of   # the binary is not notarized; clear Gatekeeper's flag
mv of ~/.local/bin/                 # or /usr/local/bin
```

Use `of-darwin-x64.tar.gz` on an Intel Mac. A `checksums.txt` next to the archives lists
their SHA-256 sums.

### From source

```bash
git clone https://github.com/maxboettinger/omnifocus-cli.git
cd omnifocus-cli
bun install
```

### Add to PATH

To make `of` available system-wide (including for other agents/tools):

```bash
# Option 1: bun link (creates a global symlink)
bun link

# Option 2: compile to standalone binary
bun run build        # produces ./of
cp of /usr/local/bin/  # or ~/.local/bin/
```

After linking or installing, verify:

```bash
of --version
```

## Usage

Commands follow a noun-verb pattern: `of <noun> <verb> [args] [options]`. Every noun has a
one-letter alias — `of t list` is `of task list`, `of p`, `of g` (tag), `of f`, `of i`, `of b`
— and every verb has one too, so `of t c 42` completes task 42 and `of t n l 42` lists its
notifications. Aliases are fixed letters, never prefixes, so they stay stable as verbs are
added; `of <noun> --help` shows them as `complete|c`. Flags are never abbreviated.
The standalone reports keep their own short spellings where the single letter is taken:
`of fc` is `of forecast`.

All commands support `--json` for machine-readable output. When stdout is piped (not a TTY), JSON is the default.

### Status at a glance

Active items render exactly as they always have. Anything that is *not* simply actionable
is marked with a glyph, so a finished or waiting item is never mistaken for a live one:

```
$ of task list --filter all
 42  ⚑ Buy milk Errands [shopping] due:2026-09-01
 43  ✓ O̶l̶d̶ ̶t̶i̶r̶e̶s̶ ̶s̶o̶l̶d̶ Car
 44  ⊘ C̶a̶l̶l̶ ̶t̶h̶e̶ ̶g̶a̶r̶a̶g̶e̶ Car
 45  ‖ Pay the invoice Car
 46  → Confirm the appointment Car
```

| Glyph | Meaning |
| --- | --- |
| *(none)* | Active, available to work on |
| `✓` | Completed, or sitting inside a completed project |
| `⊘` | Dropped, or sitting inside a dropped project |
| `‖` | Blocked by a preceding task in a sequential group (an on-hold project) |
| `→` | Deferred to a future date |

The last two matter most in `--filter all`, `task search` and `tag tasks`; the default
`available` filter never shows them. Completed and dropped items also get their name dimmed
and struck through, and `task show` states the status on its own line under the name
(`✓ Completed 2026-09-01`, `⊘ Dropped (inherited)` for a status held only through the
project or parent). Projects carry the same glyphs in `project list` and `project show`.

The glyph — not the color — carries the meaning, so the cue survives `NO_COLOR` and
terminals that ignore strikethrough. `--json` output is unaffected apart from three new
task fields: `dropped`, `effectivelyCompleted` and `effectivelyDropped`.

### Short task IDs

Every task shown in a human-readable listing (`task list`, `task search`, `task show`,
`forecast`, `collect`) is prefixed with a small number:

```
$ of task list
 42  ⚑ Buy milk Errands [shopping] due:2026-09-01
127  Call the dentist Health
```

Any command that takes a task reference accepts that number in place of a name or the
full OmniFocus ID:

```bash
of t complete 42                 # short for `of task complete 42`
of t complete 42 127             # several at once
of t move 42 tomorrow            # short for `of task move 42 tomorrow`
of task update 42 --due 2026-04-01
of task delete 127 --confirm
of task search --id 42           # `task search --id` takes a number too
```

A number always refers to the same task once assigned, and numbers are never reused — a
stale or pruned number resolves to "not found" rather than a different task. Numbers are
cached at `~/.cache/omnifocus-cli/short-ids.json` (override with `$XDG_CACHE_HOME` or
`$OF_SHORT_ID_CACHE`). This is purely a human-mode convenience: `--json` output and piped
output always carry the real OmniFocus ID, never the short number.

### Scripting contract

Built for both humans and scripts/agents:

- **stdout**: human-formatted on a terminal, JSON when piped or with `--json`.
- **stderr**: human-readable messages on a terminal; when piped, one JSON object per line —
  errors as `{"ok": false, "error": "...", "candidates": [...]?}` (mirroring the bridge
  protocol) and warnings as `{"warning": "..."}`.
- **Exit codes**: `0` on success, `1` on any error (including missing `--confirm`).
- **Colors**: ANSI colors only on a terminal; [`NO_COLOR`](https://no-color.org/) disables
  them, `FORCE_COLOR` forces them.
- **Progress**: in human mode on an interactive terminal, a spinner on stderr shows which
  OmniFocus round-trip is in flight and is erased before output appears. It never appears in
  JSON mode (`--json` or piped stdout), under `CI`, or on `TERM=dumb`. The JSON interface is
  for agents and carries no UI chrome.
- **Elapsed time**: a grey summary below the result pairs the count or outcome with the
  run time, such as `3 tasks · 423ms` or `1 task completed · 1.2s`. Limit warnings follow
  the summary. Short errors and empty results include the time on the same line.
  Timing goes to stderr under the same conditions as the spinner.

### Tasks

```bash
of task add "Buy groceries" --due 2026-03-05 --flag --tag errand
of task list --filter flagged --limit 10
of task search "groceries"
of task search --id 42                           # look one task up by short id or OmniFocus id
of task show "Buy groceries"
of task update --id abc123 --due 2026-04-01
of task complete "Buy groceries"
of task complete "Buy groceries" --incomplete    # mark incomplete
of t complete 42 43 "Call mom"                   # several refs; each reported, exit 1 if any failed
of task move 42 tomorrow                         # reschedule due date
of task move 42 "fri 5pm" --defer mon --planned thu   # any of the three dates, combinable
of task move 42 clear                            # remove the due date
of task delete "Buy groceries" --confirm         # permanent deletion
of task add "Buy milk" --parent "Buy groceries"
of task tag "Buy groceries" --tag urgent
of task notification list --id abc123
of task notification add --id abc123 --kind absolute --at 2026-03-05T09:00 --repeat 1h
of task notification update --id abc123 --notification-id notif-1 --repeat clear
of task notification delete --id abc123 --notification-id notif-1
of task notification clear --id abc123 --confirm
```

`task complete` takes any number of task references (short ids, names, or a single `--id`). With
one reference the JSON output is the completed task object, exactly as before. With several,
every reference is attempted in order and the JSON output is an array of per-reference
results — `{"ref", "ok": true, ...task}` or `{"ref", "ok": false, "error", "candidates"?}` —
and the exit code is `1` if any of them failed.

### Dates

Every date option (`--due`, `--defer`, `--planned`, and `task move`'s positional) accepts what
OmniFocus's own date fields accept, because the CLI hands the text to OmniFocus's parser:

```bash
of t move 42 tomorrow          of t move 42 "fri 5pm"        of t move 42 2d
of t move 42 "next week"       of t move 42 10.9.            of t move 42 noon
of task add "Call mom" --due sat --defer "tom 9am"
```

When the text names a day but no time, the app's default time for that field (Preferences →
Dates & Times: due, defer, planned) is applied, exactly as typing it into OmniFocus would.
Exact ISO forms (`2026-09-10`, `2026-09-10T14:30`) are parsed locally and unchanged: a bare
ISO date stays at midnight, so existing scripts keep their behavior. `clear` removes a date.

Every date write is read back from OmniFocus and compared; a value the app did not store
is reported as an error, never as a success. The confirmation lists every date the task now
carries, in planned → defer → due order, with the ones you changed highlighted:

```
$ of t move 13 tomorrow
✓ Moved: Pay the invoice (13)
  • Planned: Wed, Sep 2, 2026 at 09:00 AM
  ● Due: Thu, Sep 3, 2026 at 06:00 PM
```
 Text OmniFocus cannot parse fails with
`Could not understand date "..."` before anything is changed, and the `changes` list in the
result shows the resolved time (`due: tomorrow → 2026-09-03T18:00`).

Notification duration flags (`--offset`, `--repeat`) accept `[-+]?((\d+h)?(\d+m)?(\d+s)?)` such as `-1h`, `30m`, `1h30m`, `90s`, `+2h15m`. Explicit zeros are valid: `--offset 0s` fires a due-relative notification exactly at the due time.

### Task Notifications

```bash
# list notifications on a task
of task notification list --id abc123

# add absolute reminder
of task notification add --id abc123 --kind absolute --at 2026-03-05T09:00

# add due-relative reminder (for example, 1 hour before due date)
of task notification add --id abc123 --kind due-relative --offset -1h

# update repeat interval or clear it
of task notification update --id abc123 --notification-id notif-1 --repeat 2h
of task notification update --id abc123 --notification-id notif-1 --repeat clear

# delete one reminder / clear all reminders
of task notification delete --id abc123 --notification-id notif-1
of task notification clear --id abc123 --confirm
```

### Projects

```bash
of project add "Home Reno" --sequential --folder Personal
of project list --status active
of project show "Home Reno"
of project update "Home Reno" --status onhold
of project rename "Home Reno" "Kitchen Remodel"
of project delete "Home Reno" --confirm
```

### Tags

```bash
of tag add urgent
of tag list --count
of tag tasks errand --limit 20
of tag rename old-name new-name
of tag delete old-name --confirm
```

### Folders

```bash
of folder add Personal --parent Life
of folder list --search Work --count
```

### Inbox

```bash
of inbox list --limit 10
of inbox add "Quick thought"                      # same command as task add; lands in the inbox
of inbox add "Call bank" --project Finance        # --project files it into the project, like task add
of inbox process <ref> --project "Errands" --tag errand
echo '[{"id":"id1","project":"Errands"},{"id":"id2","complete":true}]' | of inbox process-many
```

### Bulk Operations

```bash
echo '[{"name": "Task 1"}, {"name": "Task 2"}]' | of bulk add
echo '[{"id": "abc", "due": "2026-04-01"}]' | of bulk update
echo '["id1", "id2"]' | of bulk complete
```

Bulk commands (and `inbox process-many`) read their JSON payload from stdin and error
immediately with a usage example if nothing is piped. A bulk command takes up to 100 items. Large
payloads are streamed to the bridge instead of passed as process arguments.

### Shell completions

```bash
of completion bash   # or zsh, fish
```

Completion scripts are generated from the live command tree, so they always match the
installed version. For example: `of completion zsh > ~/.zfunc/_of`.

### Reports

```bash
of forecast --days 3          # today's categorized task view (of fc)
of review --days 7            # weekly review summary
of stats                      # task/project statistics
of collect --days 14          # recently completed tasks
```

## Command Reference

| Command | Description |
|---------|-------------|
| `task add` | Create a task; `--parent`/`--parent-id` makes it a subtask. Also takes `--estimate <minutes>`, `--repeat <rrule>` and `--repeat-method <method>` |
| `task list` | List tasks by filter (available, flagged, due-soon, overdue, inbox, all) |
| `task update` | Update task properties, including `--note-append`, `--remove-tag`, `--unflag`, `--estimate <minutes\|clear>`, `--parallel` and `--repeat-method` |
| `task complete` | Complete (or reopen with `--incomplete`) one or more tasks |
| `task move` | Reschedule a task's due (positional), `--defer`, `--planned` dates |
| `task delete` | Permanently delete a task (requires `--confirm`) |
| `task search` | Search tasks by name, or look one up with `--id` |
| `task show` | Show task details |
| `task notification list` | List notifications on a task |
| `task notification add` | Add a notification to a task |
| `task notification update` | Update an existing task notification |
| `task notification delete` | Delete a task notification |
| `task notification clear` | Clear all task notifications (requires `--confirm`) |
| `task tag` | Apply tags to a task |
| `project add` | Create a new project |
| `project list` | List projects; `--full` for every field, `--active-only` for projects with open tasks |
| `project show` | Show project details |
| `project update` | Update project properties, including `--note-append`, `--parallel` and `--unflag` |
| `project rename` | Rename a project |
| `project delete` | Delete a project (requires `--confirm`) |
| `tag add` | Create a new tag |
| `tag list` | List all tags; `--active-only` keeps tags with active tasks |
| `tag tasks` | List tasks with a specific tag |
| `tag rename` | Rename a tag |
| `tag delete` | Delete a tag (requires `--confirm`) |
| `folder add` | Create a new folder |
| `folder list` | List folders |
| `inbox list` | List inbox tasks; `--newest-first` sorts by creation date before `--limit` |
| `inbox add` | Create a task in the inbox, same command as `task add`; `--project` files it |
| `inbox process` | Process an inbox task (same edit flags as `task update`, plus complete and delete); `--dry-run` shows the changes only |
| `inbox process-many` | Process inbox tasks from JSON (stdin) |
| `bulk add` | Create tasks from JSON (stdin) |
| `bulk update` | Update tasks from JSON (stdin) |
| `bulk complete` | Complete tasks by ID (stdin) |
| `forecast` (`fc`) | Daily categorized forecast (overdue, due, planned, upcoming); `--include-flagged` and `--include-available` add those buckets |
| `review` | Weekly review summary |
| `stats` | Task and project statistics |
| `collect` | List recently completed tasks |
| `t p g f i b` | One-letter aliases for task, project, tag, folder, inbox, bulk |

Verb aliases, per noun (`of <noun> --help` lists them):

| Noun | Verb aliases |
|------|--------------|
| `task` | `a`dd `l`ist `s`how `f` search `u`pdate `m`ove `c`omplete `g` tag `d`elete `n`otification |
| `task notification` | `l`ist `a`dd `u`pdate `d`elete `c`lear |
| `project` | `a`dd `l`ist `s`how `u`pdate `r`ename `d`elete |
| `tag` | `a`dd `l`ist `t`asks `r`ename `d`elete |
| `folder` | `a`dd `l`ist |
| `inbox` | `l`ist `a`dd `p`rocess (`process-many` has none) |
| `bulk` | `a`dd `u`pdate `c`omplete |

## Development

```bash
bun test                          # run all tests
bun run check                     # Biome lint + format check
bun run typecheck                 # TypeScript strict mode
bun run build                     # compile to standalone binary: ./of
bun run dev -- task list --json   # run in dev mode
bun run bench                     # benchmarks against scripts/bench-baseline.json
bun run test:live --confirm       # smoke test against the real OmniFocus app
scripts/build-release.sh          # both Mac binaries + checksums into dist/
```

`bun run bench --live` also times read-only commands against OmniFocus, and `--update` rewrites
the baseline. `test:live` creates one project named `of-selftest-<timestamp>`, works inside it and
deletes it again.

### Releasing

Bump `version` in `package.json`, add the matching section to `CHANGELOG.md`, commit, and push
a `vX.Y.Z` tag. The release workflow builds the binaries, creates the GitHub release with the
changelog section as notes, publishes to npm, and updates the Homebrew tap.

### Architecture

Three layers:

1. **CLI** (`src/commands/`): one Commander file per noun. Parses arguments, calls the client, prints the result. Assembled by `src/program.ts`; `src/index.ts` is the executable entry point.
2. **Client** (`src/core/client.ts`): implements the `OmniFocusClient` interface. Each method maps to one bridge op.
3. **Bridge** (`src/core/bridge.ts` + `src/jxa/bridge.js`): one JXA script, JSON command in, JSON response out. Commands over 128KB go through stdin (`@stdin`) to stay under ARG_MAX.

Design notes live in the `docs.md` file next to each layer. Tests run against mocks and a stubbed
bridge environment, so they need neither OmniFocus nor a network.

## License

[MIT](LICENSE)
