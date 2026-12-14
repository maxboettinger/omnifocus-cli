<p align="center">
  <img src="docs/assets/logo.png" width="144" height="144" alt="">
</p>

<h1 align="center">omnifocus-cli</h1>

<p align="center">
  <a href="https://github.com/maxboettinger/omnifocus-cli/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/maxboettinger/omnifocus-cli/ci.yml?branch=main&amp;label=CI" alt="CI status on main"></a>
  <a href="https://github.com/maxboettinger/omnifocus-cli/releases/latest"><img src="https://img.shields.io/github/v/release/maxboettinger/omnifocus-cli" alt="Latest GitHub release"></a>
  <a href="https://github.com/maxboettinger/homebrew-tap"><img src="https://img.shields.io/badge/Homebrew-tap-FBB040?logo=homebrew&amp;logoColor=white" alt="Homebrew tap"></a>
  <a href="LICENSE"><img src="https://img.shields.io/github/license/maxboettinger/omnifocus-cli" alt="MIT license"></a>
</p>

<p align="center">
  Manage OmniFocus tasks and projects from the macOS terminal with <code>of</code>.
</p>

<p align="center">
  <a href="docs/commands.md">Command guide</a> ·
  <a href="https://github.com/maxboettinger/omnifocus-cli/releases">Downloads</a> ·
  <a href="CHANGELOG.md">Changelog</a> ·
  <a href="docs.md">Development</a>
</p>

## Install

Requires macOS and OmniFocus. [Homebrew](https://brew.sh/) includes shell completions.

```sh
brew install maxboettinger/tap/omnifocus-cli
```

[Standalone binaries and source builds](docs/commands.md#installation)

## Quick start

Open OmniFocus. On first run, allow your terminal to control OmniFocus when macOS asks.
Manage access in **System Settings → Privacy & Security → Automation**.

```sh
of forecast
of inbox list --newest-first --limit 5
of task list --filter flagged
```

## Commands

| Action | Example |
| --- | --- |
| [Add an inbox task](docs/commands.md#inbox) | `of inbox add "Renew passport" --due "fri 5pm"` |
| [Find a task](docs/commands.md#tasks) | `of task search "passport"` |
| [List active projects](docs/commands.md#projects-folders-and-tags) | `of project list --status active` |
| [Count tasks by tag](docs/commands.md#projects-folders-and-tags) | `of tag list --count` |
| [Review the past week](docs/commands.md#reports) | `of review --days 7` |
| [Import tasks from JSON](docs/commands.md#bulk-edits) | `of bulk add < tasks.json` |

Run `of --help` for all commands or add `--help` to any command for its options.

## Scripting

`of` writes JSON with full OmniFocus IDs when you pipe or redirect stdout.
Use `--json` in a terminal.

```sh
of task list --filter overdue | jq -r '.[] | [.id, .name] | @tsv'
```

## License

[MIT license](LICENSE)

This independent project has no affiliation with or endorsement from
[The Omni Group](https://www.omnigroup.com/). OmniFocus is a trademark of The Omni Group.
