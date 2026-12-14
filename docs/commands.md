# Command guide

[Quick start](../README.md) · [Installation](#installation) · [Tasks](#tasks) ·
[Dates](#dates) · [Notifications](#notifications) · [Inbox](#inbox) ·
[Projects, folders and tags](#projects-folders-and-tags) · [Reports](#reports) ·
[Scripting](#scripting)

Run `of --help` to see the command groups. Add `--help` at any level to see
options and shortcuts. For example, `of task --help` lists `complete|c`,
so `of t c 42` means `of task complete 42`.

| Group | Shortcut | Commands |
| --- | --- | --- |
| `task` | `t` | add, list, search, show, update, move, tag, complete, delete |
| `task notification` | `t n` | add, list, update, delete, clear |
| `inbox` | `i` | add, list, process, process-many |
| `project` | `p` | add, list, show, update, rename, delete |
| `folder` | `f` | add, list |
| `tag` | `g` | add, list, tasks, rename, delete |
| `bulk` | `b` | add, update, complete |

## Installation

`of` uses Apple Events to control OmniFocus on macOS. Open OmniFocus before
running your first command. Only the source build requires Bun.

### Homebrew

```sh
brew install maxboettinger/tap/omnifocus-cli
```

If Homebrew asks you to trust the tap, review
[the formula](https://github.com/maxboettinger/homebrew-tap) and run
`brew trust maxboettinger/tap` before retrying.

### Standalone binary

Download the archive for your Mac and `checksums.txt` from the same
[release](https://github.com/maxboettinger/omnifocus-cli/releases).
Choose `of-darwin-arm64.tar.gz` for Apple Silicon or `of-darwin-x64.tar.gz` for Intel.

In the download directory, run the commands below. On Intel, change `arm64`
to `x64` in the first line. The checksum must match before extraction.

```sh
archive=of-darwin-arm64.tar.gz
grep -F " $archive" checksums.txt | shasum -a 256 -c - &&
  tar -xzf "$archive" &&
  mkdir -p "$HOME/.local/bin" &&
  install -m 755 of "$HOME/.local/bin/of"
```

Make sure `~/.local/bin` is on your `PATH`. The binaries aren't notarized.
If macOS blocks the first launch, review the download before allowing it in
**System Settings → Privacy & Security**.

### Build from source

Install [Bun](https://bun.sh/) 1.0 or later, then build the standalone executable.

```sh
git clone https://github.com/maxboettinger/omnifocus-cli.git
cd omnifocus-cli
bun install
bun run build
./of --version
```

Move `of` to a directory on your `PATH`, or use `bun link` to run the source
directly. For local development, `bun run dev -- task list` runs the CLI and
`bun run verify` checks formatting, types, and tests. See [development notes](../docs.md)
for the architecture, benchmarks, and release process.

### Shell completions

Homebrew installs completions. For other installs, run `of completion zsh`,
`of completion bash`, or `of completion fish` and save the output in your
shell's completion directory.

## Tasks

`of task list` returns up to 20 available tasks. Use `--limit` to change the
count. The filters are `available`, `flagged`, `due-soon`, `overdue`, `inbox`,
and `all`. Even `all` skips completed tasks. Use `of collect` for those.

```sh
of task list --filter flagged --limit 10
of task search "passport"
of task show 42
of task search --id 42
```

Search checks names first, then notes. An exact ID lookup also finds completed tasks.

### Short IDs

Replace `42` and `43` in these examples with the numbers next to your tasks.
Most task commands also accept a name in place of the number. For an exact
match, pass the full OmniFocus ID with `--id`.

```sh
of task add "Plan holiday" --flag --estimate 30
of task add "Compare train fares" --parent "Plan holiday"
of task update 42 --note-append "Check rail passes" --unflag
of task complete 42 43
of task complete 42 --incomplete
```

Use `--repeat` with a recurrence rule and `--repeat-method` to set up a repeating
task. See `of task update --help` for all edit options.

Short IDs belong to one local cache. By default, `of` keeps them in
`~/.cache/omnifocus-cli/short-ids.json`. Set `XDG_CACHE_HOME` to change the cache
directory or `OF_SHORT_ID_CACHE` to choose the file. Use full IDs in scripts.

### Status symbols

| Symbol | Meaning |
| --- | --- |
| `⚑` | Flagged |
| `✓` | Completed, directly or through a parent |
| `⊘` | Dropped, directly or through a parent |
| `‖` | Blocked task or project on hold |
| `→` | Deferred until a future date |

## Dates

In `of task move 42 tomorrow`, `tomorrow` sets the due date.
Use `--defer` for when you can start and `--planned` for when you intend to work.
You can set each field separately or combine them.

```sh
of task move 42 "fri 5pm" --defer mon --planned thu
of task move 42 clear
of task update 42 --due 2027-04-15T17:00 --planned clear
```

OmniFocus interprets phrases such as `tomorrow`, `2d`, and `next week`.
When you omit the time, the app uses the default for that field in
**Dates & Times**. An ISO date such as `2027-04-15` means local midnight.
Use `YYYY-MM-DDTHH:mm` for an exact local time or `clear` to remove a date.
After a change, `of` reads the dates back to verify what OmniFocus saved.

## Notifications

To get a reminder an hour before a task is due, use a negative offset.
For a reminder at the due time, use `0s`. For a fixed time, use `--at`.

```sh
of task notification add 42 --kind due-relative --offset -1h
of task notification add 42 --kind absolute --at 2027-04-15T09:00
of task notification list 42
```

Replace `notif-1` with an ID from the list. Durations combine hours, minutes,
and seconds, such as `1h30m` or `90s`.

```sh
of task notification update 42 --notification-id notif-1 --repeat 30m
of task notification update 42 --notification-id notif-1 --repeat clear
```

`of task notification delete 42 --notification-id notif-1` removes one reminder.
`of task notification clear 42 --confirm` removes all reminders for the task.

## Inbox

`inbox add` and `task add` both send new tasks to the inbox unless you specify
a project or parent. To file an existing item, preview the change
with `--dry-run`, then repeat the command without that flag.

```sh
of inbox list --newest-first --limit 10
of inbox process 42 --project "Travel" --tag errands --dry-run
```

`inbox process` also accepts task edits, `--complete`, or `--delete --confirm`.

## Projects, folders and tags

```sh
of folder add Personal
of project add "Travel" --folder Personal --sequential
of tag add errands
of task add "Pick up passport" --project "Travel" --tag errands
of task tag 42 errands
of tag tasks errands --limit 10
```

`of project list --status active` filters by project status.
`of project list --active-only` selects projects with open tasks.
Use `--full` for details or `--count` for task counts.

```sh
of folder list --search Personal --count
of project show "Travel"
of project update "Travel" --status onhold
of project rename "Travel" "Summer trip"
of tag list --active-only --count
of tag rename errands shopping
```

Deleting a task, project, or tag requires `--confirm`. Check the target first.
For example, `of task delete 42 --confirm` permanently deletes that task.

## Reports

| Command | Result |
| --- | --- |
| `of forecast --days 3` | Overdue, due, planned, and upcoming tasks |
| `of review --days 7` | Activity and project progress for the last week |
| `of collect --days 14` | Tasks completed in the last two weeks |
| `of stats` | Task and project counts |

`of fc` is short for `of forecast`. Add `--include-flagged` or
`--include-available` to include those groups.

## Scripting

When you pipe or redirect stdout, `of` writes JSON with full OmniFocus IDs.
Use `--json` to force JSON in a terminal. The following pipeline uses
[jq](https://jqlang.org/) to print each ID and task name on one line.

```sh
of task list --filter flagged | jq -r '.[] | [.id, .name] | @tsv'
```

Progress and timing appear only in interactive mode. Redirect stderr separately
to capture runtime errors and warnings as one JSON object per line. Errors
include `ok: false`, `error`, and sometimes `candidates`. Warnings use `warning`.

`of task complete 42` returns one object. With several tasks, it
tries each in order and returns an array with `ref` and `ok` for each one.
It exits with status 1 if any task failed and 0 if all succeeded.

### Bulk edits

Pipe a nonempty JSON array into each command. The three `bulk` commands accept
up to 100 items per call. Replace sample IDs with full OmniFocus IDs.

```sh
echo '[{"name":"Book train"},{"name":"Book hotel"}]' | of bulk add
echo '[{"id":"id1","due":"2027-04-15"}]' | of bulk update
echo '["id1","id2"]' | of bulk complete
echo '[{"id":"id1","project":"Travel"},{"id":"id2","complete":true}]' | of inbox process-many
```

Check each result's `ok` field before retrying. In JSON mode, a batch can exit
with status 0 even if individual items failed. If any inbox item includes
`"delete": true`, pass `--confirm` on the command line to authorize the batch.
