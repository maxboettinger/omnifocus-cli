#!/usr/bin/env bun
/**
 * Live smoke test against the real OmniFocus app. Writes are limited to one project named
 * `of-selftest-<epoch seconds>` that the script creates and deletes again.
 *
 *   bun run scripts/live-smoke.ts --confirm
 *
 * Without --confirm the script lists its steps on stderr, talks to nothing and exits 2.
 * Progress goes to stderr (`ok <step> <ms>` or `FAIL <step> <reason>`), a JSON summary
 * `{ ok, steps: [{ name, ok, ms }] }` goes to stdout (a table on a TTY).
 * Exit codes: 0 every step and the cleanup passed, 1 a step failed, 2 missing --confirm.
 */
import { join } from "node:path";

const CLI = join(import.meta.dir, "../src/index.ts");

interface StepResult {
	name: string;
	ok: boolean;
	ms: number;
}

interface Run {
	exit: number;
	// biome-ignore lint/suspicious/noExplicitAny: shapes are checked field by field below
	data: any;
	stderr: string;
}

const stamp = Math.floor(Date.now() / 1000);
const PROJECT = `of-selftest-${stamp}`;
const TASK = `selftest-task-${stamp}`;
const RENAMED = `${TASK}-renamed`;
const SUBTASK = `selftest-subtask-${stamp}`;

const state = { projectId: "", taskId: "", subId: "" };

/** Runs the real CLI with an argv array (no shell). Never throws on a non-zero exit. */
function of(...args: string[]): Run {
	const proc = Bun.spawnSync(["bun", "run", CLI, "--json", ...args], {
		stdout: "pipe",
		stderr: "pipe",
		timeout: 120_000,
	});
	const out = proc.stdout.toString();
	let data: unknown = null;
	try {
		data = JSON.parse(out);
	} catch {
		// non-JSON output: data stays null
	}
	return { exit: proc.exitCode ?? 1, data, stderr: proc.stderr.toString().trim() };
}

/** Like `of`, but a non-zero exit is an error. */
function ofOk(...args: string[]): Run {
	const run = of(...args);
	if (run.exit !== 0) throw new Error(`of ${args.join(" ")} exited ${run.exit}: ${run.stderr}`);
	return run;
}

function check(condition: boolean, message: string): void {
	if (!condition) throw new Error(message);
}

/** Local calendar day, YYYY-MM-DD. */
function day(iso: string | null | undefined): string {
	if (!iso) return "none";
	const d = new Date(iso);
	const pad = (n: number) => String(n).padStart(2, "0");
	return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

// biome-ignore lint/suspicious/noExplicitAny: bridge payloads are checked field by field
function taskOf(data: any): any {
	return data?.task ?? data;
}

function showTask(id: string) {
	return taskOf(ofOk("task", "show", "--id", id).data);
}

function expectGone(...args: string[]): void {
	check(of(...args).exit === 1, `${args.join(" ")} should exit 1`);
}

const steps: { name: string; run: () => void }[] = [
	{
		name: "project add",
		run: () => {
			const { data } = ofOk("project", "add", PROJECT);
			state.projectId = data?.id ?? "";
			check(!!state.projectId, "no project id returned");
		},
	},
	{
		name: "task add",
		run: () => {
			// --project takes a name; the name is the unique one this script just created.
			const { data } = ofOk(
				...["task", "add", TASK, "--project", PROJECT, "--due", "2030-01-02"],
				...["--flag", "--note", "first note", "--estimate", "25"],
			);
			state.taskId = taskOf(data)?.id ?? data?.id ?? "";
			check(!!state.taskId, "no task id returned");
		},
	},
	{
		name: "task show",
		run: () => {
			const t = showTask(state.taskId);
			check(t.name === TASK, `name ${t.name}`);
			check(day(t.dueDate) === "2030-01-02", `due ${t.dueDate}`);
			check(t.flagged === true, "not flagged");
			check(String(t.note).includes("first note"), `note ${t.note}`);
			check(t.estimatedMinutes === 25, `estimate ${t.estimatedMinutes}`);
		},
	},
	{
		name: "task update",
		run: () => {
			ofOk(
				...["task", "update", "--id", state.taskId, "--name", RENAMED, "--due", "2030-01-03"],
				...["--unflag", "--note-append", "second note"],
			);
			const t = showTask(state.taskId);
			check(t.name === RENAMED, `name ${t.name}`);
			check(day(t.dueDate) === "2030-01-03", `due ${t.dueDate}`);
			check(t.flagged === false, "still flagged");
			check(
				String(t.note).includes("first note") && String(t.note).includes("second note"),
				`note ${t.note}`,
			);
		},
	},
	{
		name: "subtask add",
		run: () => {
			const { data } = ofOk("task", "add", SUBTASK, "--parent-id", state.taskId);
			state.subId = taskOf(data)?.id ?? data?.id ?? "";
			check(!!state.subId, "no subtask id returned");
			const parent = showTask(state.taskId);
			check(parent.childCount === 1, `childCount ${parent.childCount}`);
		},
	},
	{
		name: "task move",
		run: () => {
			ofOk("task", "move", "--id", state.taskId, "2030-02-01");
			const t = showTask(state.taskId);
			check(day(t.dueDate) === "2030-02-01", `due ${t.dueDate}`);
		},
	},
	{
		name: "task search",
		run: () => {
			const { data } = ofOk("task", "search", RENAMED);
			const list: { id: string }[] = Array.isArray(data) ? data : (data?.tasks ?? []);
			check(
				list.some((t) => t.id === state.taskId),
				"task id not in search result",
			);
		},
	},
	{
		name: "task complete",
		run: () => {
			ofOk("task", "complete", "--id", state.subId);
			check(showTask(state.subId).completed === true, "subtask not completed");
		},
	},
	{
		name: "task delete",
		run: () => {
			ofOk("task", "delete", "--id", state.subId, "--confirm");
			expectGone("task", "show", "--id", state.subId);
		},
	},
];

/** Runs after any failed step. Deletes only a project this run created and named of-selftest-. */
const cleanup = {
	name: "cleanup",
	run: () => {
		if (!state.projectId) return;
		// project show/delete need a positional ref; the id is passed there too, --id wins.
		const { data } = ofOk("project", "show", "--id", state.projectId, state.projectId);
		const name = String(data?.name ?? data?.project?.name ?? "");
		check(name.startsWith("of-selftest-"), `refusing to delete project "${name}"`);
		ofOk("project", "delete", "--id", state.projectId, "--confirm", state.projectId);
		expectGone("project", "show", "--id", state.projectId, state.projectId);
	},
};

function runStep(step: { name: string; run: () => void }): StepResult {
	const start = performance.now();
	let ok = true;
	try {
		step.run();
	} catch (error) {
		ok = false;
		console.error(`FAIL ${step.name} ${error instanceof Error ? error.message : String(error)}`);
	}
	const ms = Math.round(performance.now() - start);
	if (ok) console.error(`ok ${step.name} ${ms}`);
	return { name: step.name, ok, ms };
}

function main(): void {
	if (!process.argv.includes("--confirm")) {
		console.error(`live-smoke writes to OmniFocus (one project, ${PROJECT}). Steps:`);
		for (const step of [...steps, cleanup]) console.error(`  ${step.name}`);
		console.error("rerun with --confirm to run them");
		process.exit(2);
	}

	const results: StepResult[] = [];
	try {
		for (const step of steps) {
			const result = runStep(step);
			results.push(result);
			if (!result.ok) break;
		}
	} finally {
		results.push(runStep(cleanup));
	}

	const ok = results.every((r) => r.ok);
	if (process.stdout.isTTY) {
		for (const r of results) console.log(`${r.ok ? "ok  " : "FAIL"} ${r.name} ${r.ms} ms`);
	} else {
		console.log(JSON.stringify({ ok, steps: results }));
	}
	process.exit(ok ? 0 : 1);
}

main();
