/**
 * Surface pin: characterises the CLI as it behaves today (help text,
 * aliases, JSON and human output, exit codes, shell completion and the op
 * string of every real client method). Snapshots record current behaviour;
 * a refactor must leave them unchanged.
 *
 * Builds its own runner on `buildProgram(createMockClient())` and does not
 * use test/helpers/run.ts.
 */

import { afterAll, beforeAll, describe, expect, mock, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import type { Command } from "commander";
import { createClient } from "../../src/core/client.js";
import type { ForecastResult, OmniFocusClient, ReviewResult } from "../../src/core/types.js";
import { buildProgram } from "../../src/program.js";
import { createMockClient } from "../fixtures/mock-client.js";
import { MOCK_TASK, errorResponse, successResponse } from "../fixtures/mock-responses.js";
import { withEnv, withStdin, withStreamTTY } from "../helpers/env.js";

const COMMANDS = [
	"task add",
	"task list",
	"task show",
	"task update",
	"task complete",
	"task delete",
	"task search",
	"task tag",
	"task move",
	"task notification list",
	"task notification add",
	"task notification update",
	"task notification delete",
	"task notification clear",
	"project add",
	"project list",
	"project show",
	"project update",
	"project rename",
	"project delete",
	"tag add",
	"tag list",
	"tag tasks",
	"tag rename",
	"tag delete",
	"folder add",
	"folder list",
	"inbox list",
	"inbox add",
	"inbox process",
	"inbox process-many",
	"bulk add",
	"bulk update",
	"bulk complete",
	"forecast",
	"review",
	"stats",
	"collect",
	"completion",
];

const HELP_PATHS = [
	"",
	...COMMANDS,
	"task",
	"project",
	"tag",
	"folder",
	"inbox",
	"bulk",
	"task notification",
];

/** Aliases as Commander reports them for every path (nouns and leaves). */
const ALIASES: Record<string, string[]> = {
	task: ["t"],
	project: ["p"],
	tag: ["g"],
	folder: ["f"],
	inbox: ["i"],
	bulk: ["b"],
	forecast: ["fc"],
	"task add": ["a"],
	"task list": ["l"],
	"task show": ["s"],
	"task update": ["u"],
	"task complete": ["c"],
	"task delete": ["d"],
	"task search": ["f"],
	"task tag": ["g"],
	"task move": ["m"],
	"task notification": ["n"],
	"task notification list": ["l"],
	"task notification add": ["a"],
	"task notification update": ["u"],
	"task notification delete": ["d"],
	"task notification clear": ["c"],
	"project add": ["a"],
	"project list": ["l"],
	"project show": ["s"],
	"project update": ["u"],
	"project rename": ["r"],
	"project delete": ["d"],
	"tag add": ["a"],
	"tag list": ["l"],
	"tag tasks": ["t"],
	"tag rename": ["r"],
	"tag delete": ["d"],
	"folder add": ["a"],
	"folder list": ["l"],
	"inbox list": ["l"],
	"inbox add": ["a"],
	"inbox process": ["p"],
	"inbox process-many": [],
	"bulk add": ["a"],
	"bulk update": ["u"],
	"bulk complete": ["c"],
	review: [],
	stats: [],
	collect: [],
	completion: [],
};

interface Row {
	/** Row label, also the snapshot key. */
	name: string;
	argv: string[];
	/** JSON text piped to stdin for stdin verbs. */
	stdin?: string;
}

const row = (argv: string, stdin?: string): Row => ({
	name: argv + (stdin ? ` < ${stdin}` : ""),
	argv: argv.match(/"[^"]*"|\S+/g)?.map((a) => a.replace(/^"|"$/g, "")) ?? [],
	stdin,
});

/** Per leaf command: required arguments only, then every option set. */
const INVOCATIONS: Row[] = [
	row('task add "Buy milk"'),
	row(
		'task add "Buy milk" --due 2026-03-10 --defer 2026-03-08 --planned 2026-03-09 --note "A note" --tag urgent --tag home --flag --estimate 15 --project Errands --parent "Parent task" --parent-id parent-1 --sequential --repeat FREQ=WEEKLY --repeat-method fixed',
	),
	row("task list"),
	row("task list --filter overdue --limit 5"),
	row("task show x"),
	row("task show --id task-abc123"),
	row("task update x"),
	row(
		'task update --id task-abc123 --due 2026-03-10 --defer 2026-03-08 --planned 2026-03-09 --name "New name" --note "Replaced" --note-append "Appended" --tag urgent --remove-tag home --flag --estimate 20 --project Errands --sequential --repeat FREQ=DAILY --repeat-method fixed --complete',
	),
	row(
		"task update x --unflag --parallel --incomplete --due clear --defer clear --planned clear --estimate clear --repeat clear",
	),
	row("task complete x"),
	row("task complete x y"),
	row("task complete --id task-abc123 --incomplete"),
	row("task delete x --confirm"),
	row("task delete --id task-abc123 --confirm"),
	row("task search groceries"),
	row("task search --id task-abc123 --limit 5"),
	row("task tag x urgent"),
	row("task tag --id task-abc123 urgent home"),
	row("task move x tomorrow"),
	row("task move --id task-abc123 2026-03-10 --defer 2026-03-08 --planned 2026-03-09"),
	row("task notification list x"),
	row("task notification list --id task-abc123"),
	row("task notification add x --kind absolute --at 2026-03-04T09:00"),
	row("task notification add --id task-abc123 --kind due-relative --offset -1h30m --repeat 1h"),
	row("task notification update x --notification-id notif-1 --at 2026-03-05T09:00"),
	row(
		"task notification update --id task-abc123 --notification-id notif-1 --at 2026-03-05T09:00 --offset -30m --repeat clear",
	),
	row("task notification delete x --notification-id notif-1"),
	row("task notification delete --id task-abc123 --notification-id notif-1"),
	row("task notification clear x --confirm"),
	row("task notification clear --id task-abc123 --confirm"),
	row('project add "Home"'),
	row('project add "Home" --folder Personal --status onhold --sequential --note "A note" --flag'),
	row("project list"),
	row(
		"project list --status active --folder Personal --full --search Home --count --active-only --limit 5",
	),
	row("project show Home"),
	row("project show Home --id proj-abc123"),
	row("project update Home"),
	row(
		'project update --id proj-abc123 --name "New" --note "N" --note-append "More" --status onhold --folder Personal --sequential --flag',
	),
	row("project update Home --parallel --unflag"),
	row('project rename Home "New name"'),
	row('project rename Home "New name" --id proj-abc123'),
	row("project delete Home --confirm"),
	row("project delete Home --id proj-abc123 --confirm"),
	row("tag add urgent"),
	row("tag list"),
	row("tag list --search ur --count --active-only --limit 5"),
	row("tag tasks urgent"),
	row("tag tasks urgent --limit 5"),
	row("tag rename old new"),
	row("tag delete old --confirm"),
	row("folder add Personal"),
	row("folder add Child --parent Personal"),
	row("folder list"),
	row("folder list --search Per --count --limit 5"),
	row("inbox list"),
	row("inbox list --newest-first --limit 5"),
	row('inbox add "Buy milk"'),
	row(
		'inbox add "Buy milk" --due 2026-03-10 --defer 2026-03-08 --planned 2026-03-09 --note "A note" --tag urgent --flag --estimate 15 --project Errands --parent "Parent task" --parent-id parent-1 --sequential --repeat FREQ=WEEKLY --repeat-method fixed',
	),
	row("inbox process x"),
	row(
		'inbox process x --due 2026-03-10 --defer 2026-03-08 --planned 2026-03-09 --name "N" --note "Replaced" --note-append "Appended" --tag urgent --remove-tag home --flag --estimate 20 --project Errands --sequential --repeat FREQ=DAILY --repeat-method fixed --complete --dry-run',
	),
	row(
		"inbox process x --unflag --parallel --due clear --defer clear --planned clear --estimate clear --repeat clear",
	),
	row("inbox process x --delete --confirm"),
	row("inbox process-many", '[{"id":"id1","project":"Errands"}]'),
	row("inbox process-many --confirm", '[{"id":"id1","delete":true}]'),
	row("bulk add", '[{"name":"Task 1"}]'),
	row("bulk update", '[{"id":"abc","due":"2026-04-01"}]'),
	row("bulk complete", '["id1","id2"]'),
	row("bulk complete --incomplete", '["id1"]'),
	row("forecast"),
	row("forecast --days 5 --include-flagged --include-available"),
	row("review"),
	row("review --days 14"),
	row("stats"),
	row("collect"),
	row("collect --days 14"),
];

interface RunOpts {
	json?: boolean;
	stdin?: string;
	/** stdout and stderr TTY state, default false. */
	tty?: boolean;
	client?: OmniFocusClient;
}

interface RunOutcome {
	calls: { method: string; args: unknown[] }[];
	stdout: string[];
	stderr: string[];
	exitCode: number | undefined;
	threw?: string;
}

/**
 * The shared mock answers forecast and review with `{}` and collect and bulk
 * with `[]`, which gives the renderers nothing to draw. Answer with fixed
 * realistic data so the pin covers their output.
 */
function createSurfaceClient(): OmniFocusClient {
	const client = createMockClient();
	const forecast: ForecastResult = {
		meta: {
			generatedAt: "2026-03-04T08:00:00.000Z",
			today: "2026-03-04",
			upcomingDays: 3,
			totalEstimatedMinutes: 30,
			counts: {
				overdue: 1,
				dueToday: 1,
				plannedToday: 1,
				deferredToday: 1,
				flagged: 1,
				upcoming: 1,
				availableNext: 1,
			},
			dragAlerts: [
				{ name: "Buy groceries", id: "task-abc123", daysOverdue: 9, suggestion: "Split it" },
			],
		},
		overdue: [MOCK_TASK],
		due_today: [MOCK_TASK],
		planned_today: [MOCK_TASK],
		deferred_today: [MOCK_TASK],
		flagged: [MOCK_TASK],
		upcoming: [MOCK_TASK],
		available_next: [MOCK_TASK],
	};
	const review: ReviewResult = {
		meta: {
			generatedAt: "2026-03-04T08:00:00.000Z",
			periodStart: "2026-02-26",
			periodEnd: "2026-03-04",
			daysReviewed: 7,
		},
		completedTasks: [MOCK_TASK],
		summary: {
			totalCompleted: 1,
			byProject: { Errands: 1 },
			byDay: { "2026-03-01": 1 },
			totalEstimatedMinutes: 30,
		},
		projectProgress: [{ name: "Errands", taskCount: 4, completedCount: 1, percentage: 25 }],
	};
	const bulk = [
		{ ok: true, id: "task-abc123", name: "Buy groceries", changes: ["due: 2026-04-01"] },
		{ ok: false, id: "task-bad", error: "Task not found" },
	];
	client.forecast = mock(() => Promise.resolve(successResponse(forecast)));
	client.review = mock(() => Promise.resolve(successResponse(review)));
	client.collectCompleted = mock(() =>
		Promise.resolve(
			successResponse([
				{
					omnifocus_id: "task-abc123",
					name: "Buy groceries",
					project: "Errands",
					completion_date: "2026-03-01T12:00:00.000Z",
					tags: ["errand"],
					estimated_minutes: 30,
					note: "Milk",
				},
			]),
		),
	);
	client.bulkCreate = mock(() => Promise.resolve(successResponse(bulk)));
	client.bulkUpdate = mock(() => Promise.resolve(successResponse(bulk)));
	client.bulkComplete = mock(() => Promise.resolve(successResponse(bulk)));
	return client;
}

/** Re-serialise JSON without indentation; return anything else as is. */
function compact(text: string): string {
	try {
		return JSON.stringify(JSON.parse(text));
	} catch {
		return text;
	}
}

function eachCommand(cmd: Command, fn: (c: Command) => void): void {
	fn(cmd);
	for (const sub of cmd.commands) eachCommand(sub, fn);
}

function find(program: Command, path: string): Command {
	let cmd = program;
	for (const name of path.split(" ").filter(Boolean)) {
		const next = cmd.commands.find((c) => c.name() === name);
		if (!next) throw new Error(`no command: ${path}`);
		cmd = next;
	}
	return cmd;
}

function newProgram(client: OmniFocusClient): Command {
	const program = buildProgram(client);
	eachCommand(program, (c) => {
		// Fixed width so help text does not depend on the terminal.
		c.configureHelp({ helpWidth: 80 });
		c.exitOverride();
	});
	return program;
}

let cacheDir: string;
beforeAll(() => {
	cacheDir = mkdtempSync(join(tmpdir(), "of-surface-"));
});
afterAll(() => {
	rmSync(cacheDir, { recursive: true, force: true });
});

let cacheCounter = 0;

/** Each run gets its own short-id cache file, so no run sees another's aliases. */
function withIsolation<T>(fn: () => Promise<T>): Promise<T> {
	const cache = join(cacheDir, `short-ids-${cacheCounter++}.json`);
	return withEnv(
		{
			OF_SHORT_ID_CACHE: cache,
			NO_COLOR: "1",
			FORCE_COLOR: undefined,
			CI: undefined,
			TZ: "UTC",
			LC_ALL: "en_US.UTF-8",
			LANG: "en_US.UTF-8",
		},
		fn,
	);
}

async function run(argv: string[], opts: RunOpts = {}): Promise<RunOutcome> {
	const client = opts.client ?? createSurfaceClient();
	const stdout: string[] = [];
	const stderr: string[] = [];
	let exitCode: number | undefined;
	const origLog = console.log;
	const origErr = console.error;
	const origExit = process.exit;
	const fullArgv = opts.json ? ["--json", ...argv] : argv;
	let threw: string | undefined;
	await withIsolation(() =>
		withStreamTTY(process.stdout, opts.tty ?? false, () =>
			withStreamTTY(process.stderr, opts.tty ?? false, async () => {
				const program = newProgram(client);
				const out = (s: string) => stdout.push(s.replace(/\n$/, ""));
				const err = (s: string) => stderr.push(s.replace(/\n$/, ""));
				eachCommand(program, (c) => c.configureOutput({ writeOut: out, writeErr: err }));
				console.log = (...args: unknown[]) => {
					stdout.push(args.map(String).join(" "));
				};
				console.error = (...args: unknown[]) => {
					stderr.push(args.map(String).join(" "));
				};
				process.exit = ((code?: number) => {
					exitCode = code;
				}) as never;
				try {
					const parse = () => program.parseAsync(fullArgv, { from: "user" });
					if (opts.stdin !== undefined) {
						await withStdin(Readable.from([Buffer.from(opts.stdin)]), parse);
					} else {
						await parse();
					}
				} catch (error) {
					const code = (error as { exitCode?: number }).exitCode;
					if (typeof code === "number") exitCode = code;
					else threw = error instanceof Error ? error.message : String(error);
				} finally {
					console.log = origLog;
					console.error = origErr;
					process.exit = origExit;
				}
			}),
		),
	);
	const calls: RunOutcome["calls"] = [];
	for (const [method, fn] of Object.entries(client)) {
		const mocked = fn as unknown as { mock?: { calls: unknown[][] } };
		for (const args of mocked.mock?.calls ?? []) calls.push({ method, args });
	}
	return { calls, stdout, stderr, exitCode, ...(threw ? { threw } : {}) };
}

describe("CLI surface pin", () => {
	test("help text of every command is unchanged", () => {
		const program = newProgram(createMockClient());
		const help: Record<string, string> = {};
		for (const path of HELP_PATHS) {
			help[path || "(root)"] = find(program, path).helpInformation();
		}
		expect(help).toMatchSnapshot();
	});

	test("noun and verb aliases are unchanged", () => {
		const program = newProgram(createMockClient());
		const actual: Record<string, string[]> = {};
		for (const path of Object.keys(ALIASES)) actual[path] = find(program, path).aliases();
		expect(actual).toEqual(ALIASES);
		// Every leaf command in COMMANDS is covered by the literal above.
		for (const path of COMMANDS) expect(path in ALIASES).toBe(true);
	});

	test("json mode: bridge call, stdout, stderr and exit code are unchanged", async () => {
		const lines: string[] = [];
		for (const r of INVOCATIONS) {
			const out = await run(r.argv, { json: true, stdin: r.stdin });
			const calls = out.calls.map((c) => ({ [c.method]: c.args }));
			lines.push(
				[
					r.name,
					`calls=${JSON.stringify(calls)}`,
					`exit=${out.exitCode}`,
					`stdout=${compact(out.stdout.join("\n"))}`,
					`stderr=${compact(out.stderr.join("\n"))}`,
					...(out.threw ? [`threw=${out.threw}`] : []),
				].join(" | "),
			);
		}
		expect(lines).toMatchSnapshot();
	});

	test("json stdout is pretty-printed with two spaces", async () => {
		const out = await run(["task", "show", "x", "--json"]);
		expect(out.stdout.join("\n")).toBe(JSON.stringify(MOCK_TASK, null, 2));
	});

	test("human mode: output text is unchanged", async () => {
		const results: Record<
			string,
			Pick<RunOutcome, "stdout" | "stderr" | "exitCode" | "threw">
		> = {};
		for (const r of INVOCATIONS) {
			const out = await run(r.argv, { tty: true, stdin: r.stdin });
			results[r.name] = {
				stdout: out.stdout,
				stderr: out.stderr,
				exitCode: out.exitCode,
				...(out.threw ? { threw: out.threw } : {}),
			};
		}
		expect(results).toMatchSnapshot();
	});

	test("every leaf command and every option appears in an invocation row", () => {
		const program = newProgram(createMockClient());
		const rows = INVOCATIONS.map((r) => r.argv.join(" "));
		for (const path of COMMANDS.filter((p) => p !== "completion")) {
			const cmd = find(program, path);
			const forPath = rows.filter((r) => r.startsWith(path));
			expect(forPath.length).toBeGreaterThan(0);
			for (const option of cmd.options) {
				if (option.long === "--help") continue;
				const flag = option.long as string;
				expect(forPath.some((r) => r.split(" ").includes(flag))).toBe(true);
			}
		}
	});

	test("piped stdout switches to JSON without --json", async () => {
		const out = await run(["task", "list"], { tty: false });
		expect(JSON.parse(out.stdout.join("\n"))).toEqual([MOCK_TASK]);
	});

	test("ambiguity reaches stderr as JSON with candidates", async () => {
		const client = createMockClient();
		const candidates = [
			{ id: "a", name: "A" },
			{ id: "b", name: "B" },
		];
		client.getTask = (() =>
			Promise.resolve({ ok: false, error: "Ambiguous", candidates })) as never;
		const out = await run(["task", "show", "x"], { json: true, client });
		expect(out.stderr).toHaveLength(1);
		expect(JSON.parse(out.stderr[0] as string)).toEqual({
			ok: false,
			error: "Ambiguous",
			candidates,
		});
		expect(out.exitCode).toBe(1);
		// keep the helper imports honest
		expect(errorResponse("x").ok).toBe(false);
		expect(successResponse(1).ok).toBe(true);
	});

	test("destructive verbs refuse without --confirm", async () => {
		const cases: [string[], string][] = [
			[["task", "delete", "x"], "deleteTask"],
			[["project", "delete", "x"], "deleteProject"],
			[["tag", "delete", "x"], "deleteTag"],
			[["task", "notification", "clear", "x"], "clearTaskNotifications"],
		];
		for (const [argv, method] of cases) {
			const out = await run(argv, { json: true });
			expect(out.exitCode).toBe(1);
			expect(out.calls.filter((c) => c.method === method)).toHaveLength(0);
		}
	});

	test("real client sends the documented op for every method", async () => {
		const stub = join(import.meta.dir, "..", "fixtures", "bridge-stub.ts");
		const client = createClient() as unknown as Record<
			string,
			(...a: unknown[]) => Promise<unknown>
		>;
		const samples: Record<string, unknown[]> = {
			createTask: [{ name: "A", tags: ["t"] }],
			getTask: ["q", { searchCompleted: true, includeNotifications: true }],
			updateTask: [{ query: "q", due: "2026-03-10" }],
			completeTask: ["q", { id: "i", incomplete: true }],
			listTasks: [{ filter: "all", limit: 5 }],
			searchTasks: ["q", 5],
			applyTag: ["q", ["a", "b"], { id: "i" }],
			deleteTask: ["q", { id: "i", confirm: true }],
			listTaskNotifications: [{ query: "q" }],
			addTaskNotification: [{ query: "q", kind: "absolute", at: "2026-03-04T09:00" }],
			updateTaskNotification: [{ query: "q", notificationId: "n" }],
			deleteTaskNotification: [{ query: "q", notificationId: "n" }],
			clearTaskNotifications: [{ query: "q", confirm: true }],
			createProject: [{ name: "P" }],
			getProject: ["q", { id: "i" }],
			listProjects: [{ limit: 5 }],
			updateProject: [{ query: "q", name: "N" }],
			renameProject: ["q", "new", { id: "i" }],
			deleteProject: ["q", { id: "i", confirm: true }],
			createTag: ["t"],
			listTags: [{ limit: 5 }],
			renameTag: ["old", "new"],
			deleteTag: ["t", { confirm: true }],
			listTasksByTag: ["t", 5],
			createFolder: ["F", { parent: "G" }],
			listFolders: [{ limit: 5 }],
			listInbox: [5, { newestFirst: true }],
			processInbox: [{ query: "q", project: "P" }],
			forecast: [{ days: 3 }],
			review: [{ days: 7 }],
			stats: [],
			bulkCreate: [[{ name: "A" }]],
			bulkUpdate: [[{ id: "i", due: "2026-04-01" }]],
			bulkComplete: [["i1", "i2"], { incomplete: true }],
			collectCompleted: [7],
		};
		const methods = Object.keys(client);
		expect(methods.sort()).toEqual(Object.keys(samples).sort());
		const results: string[] = [];
		await withEnv({ OF_BRIDGE_BIN: stub }, async () => {
			for (const method of Object.keys(samples)) {
				const fn = client[method] as (...a: unknown[]) => Promise<{
					ok: boolean;
					data?: { lastArg: string };
				}>;
				const res = await fn.apply(client, samples[method] as unknown[]);
				results.push(`${method} => ${JSON.stringify(JSON.parse(res.data?.lastArg ?? "null"))}`);
			}
		});
		expect(results).toMatchSnapshot();
	});
});
