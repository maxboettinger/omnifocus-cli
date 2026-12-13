#!/usr/bin/env bun
/**
 * Benchmarks for the CLI. Prints JSON on a pipe and a table on a TTY, progress on stderr.
 *
 *   bun run scripts/bench.ts [--runs N] [--no-build] [--live] [--update]
 *
 * Exit codes: 0 ok, 1 a budget is exceeded, 2 usage error.
 * `--live` is the only mode that talks to OmniFocus; every live command is read-only.
 * The script never prints or stores command output, only times, item counts and exit codes.
 */
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

interface LiveResult {
	ms: number | null;
	items: number | null;
	exit?: number;
}

interface Metrics {
	startMs?: number;
	binaryMs?: number;
	binaryMb?: number;
	payloadBytes?: number;
	stubRoundTripMs?: number;
	suiteMs?: number;
	live?: Record<string, LiveResult>;
}

const ROOT = join(import.meta.dir, "..");
const CLI = join(ROOT, "src/index.ts");
const BASELINE = join(import.meta.dir, "bench-baseline.json");

/** Ratio budgets against the baseline. No absolute limits. */
const BUDGETS = {
	startMs: 1.5,
	binaryMb: 1.1,
	payloadBytes: 1.1,
	stubRoundTripMs: 1.5,
} as const;
const LIVE_BUDGET = 2.0;

const LIVE_COMMANDS: Record<string, string[]> = {
	"task list": ["task", "list", "--json"],
	"task list --limit 200": ["task", "list", "--limit", "200", "--json"],
	"task search a": ["task", "search", "a", "--json"],
	"inbox list": ["inbox", "list", "--json"],
	forecast: ["forecast", "--json"],
	"project list": ["project", "list", "--json"],
	"project list --full": ["project", "list", "--full", "--json"],
	"project list --count": ["project", "list", "--count", "--json"],
	// Both grow with the completed tasks of the last 7 days: compare `items` before reading `ms`.
	review: ["review", "--json"],
	collect: ["collect", "--json"],
	stats: ["stats", "--json"],
};

function log(message: string): void {
	process.stderr.write(`${message}\n`);
}

function usage(message: string): never {
	log(message);
	log("usage: bun run scripts/bench.ts [--runs N] [--no-build] [--live] [--update]");
	process.exit(2);
}

function median(values: number[]): number {
	const sorted = [...values].sort((a, b) => a - b);
	const mid = Math.floor(sorted.length / 2);
	const at = (i: number) => sorted[i] ?? 0;
	return sorted.length % 2 ? at(mid) : (at(mid - 1) + at(mid)) / 2;
}

function round(value: number): number {
	return Math.round(value * 100) / 100;
}

interface Timed {
	ms: number;
	exit: number;
	stdout: string;
}

/** Runs a command once and returns the elapsed time, exit code and stdout (kept in memory only). */
function timed(cmd: string[], env: Record<string, string> = {}): Timed {
	const start = performance.now();
	const proc = Bun.spawnSync(cmd, {
		cwd: ROOT,
		env: { ...process.env, ...env },
		stdout: "pipe",
		stderr: "ignore",
	});
	return {
		ms: performance.now() - start,
		exit: proc.exitCode ?? 1,
		stdout: proc.stdout.toString(),
	};
}

function medianMs(cmd: string[], runs: number, env: Record<string, string> = {}): number {
	const times: number[] = [];
	for (let i = 0; i < runs; i++) {
		const result = timed(cmd, env);
		if (result.exit !== 0)
			throw new Error(`command failed (exit ${result.exit}): ${cmd.join(" ")}`);
		times.push(result.ms);
	}
	return round(median(times));
}

function countItems(stdout: string): number | null {
	try {
		const value: unknown = JSON.parse(stdout);
		if (Array.isArray(value)) return value.length;
		if (value && typeof value === "object") {
			const lists = Object.values(value).filter(Array.isArray);
			return lists.length ? lists.reduce((sum, list) => sum + list.length, 0) : 1;
		}
	} catch {
		// not JSON: no count
	}
	return null;
}

function measureLive(runs: number): Record<string, LiveResult> {
	const live: Record<string, LiveResult> = {};
	for (const [name, args] of Object.entries(LIVE_COMMANDS)) {
		log(`live ${name}`);
		const times: number[] = [];
		let items: number | null = null;
		let failedExit = 0;
		for (let i = 0; i < runs && !failedExit; i++) {
			const result = timed(["bun", "run", CLI, ...args]);
			if (result.exit !== 0) {
				failedExit = result.exit;
				break;
			}
			times.push(result.ms);
			items = countItems(result.stdout);
		}
		live[name] = failedExit
			? { ms: null, items: null, exit: failedExit }
			: { ms: round(median(times)), items };
	}
	return live;
}

function measureBinary(runs: number): { binaryMs: number; binaryMb: number } {
	const dir = mkdtempSync(join(tmpdir(), "of-bench-"));
	try {
		const out = join(dir, "of");
		log("build binary");
		const build = Bun.spawnSync(["bun", "build", "--compile", CLI, "--outfile", out], {
			cwd: ROOT,
			stdout: "ignore",
			stderr: "ignore",
		});
		if (build.exitCode !== 0) throw new Error(`bun build failed (exit ${build.exitCode})`);
		return {
			binaryMs: medianMs([out, "--version"], runs),
			binaryMb: round(statSync(out).size / (1024 * 1024)),
		};
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
}

function measure(options: { runs: number; build: boolean; live: boolean }): Metrics {
	const { runs, build, live } = options;
	const metrics: Metrics = {};
	log("start");
	metrics.startMs = medianMs(["bun", "run", CLI, "--version"], runs);
	if (build) Object.assign(metrics, measureBinary(runs));
	metrics.payloadBytes = statSync(join(ROOT, "src/jxa/bridge.js")).size;
	log("stub round trip");
	metrics.stubRoundTripMs = medianMs(["bun", "run", CLI, "stats", "--json"], runs, {
		OF_BRIDGE_BIN: join(ROOT, "test/fixtures/bridge-stub.ts"),
	});
	log("suite");
	const suite = timed(["bun", "test"]);
	if (suite.exit !== 0) log(`warning: bun test exited ${suite.exit}, suiteMs still recorded`);
	metrics.suiteMs = round(suite.ms);
	if (live) metrics.live = measureLive(3);
	return metrics;
}

/** Null only without a file: an unreadable baseline throws, so it never skips the budgets. */
function readBaseline(path: string): Metrics | null {
	if (!existsSync(path)) return null;
	return JSON.parse(readFileSync(path, "utf-8")) as Metrics;
}

/** Returns one message per exceeded budget. */
function checkBudgets(current: Metrics, baseline: Metrics): string[] {
	const failures: string[] = [];
	for (const [key, ratio] of Object.entries(BUDGETS)) {
		const name = key as keyof typeof BUDGETS;
		const now = current[name];
		const before = baseline[name];
		if (now === undefined || before === undefined) continue;
		if (now > before * ratio) failures.push(`${name}: ${now} > ${before} x ${ratio}`);
	}
	for (const [name, result] of Object.entries(current.live ?? {})) {
		const before = baseline.live?.[name];
		if (!before || before.ms === null) continue;
		if (result.ms === null) failures.push(`live.${name}.ms: failed (exit ${result.exit})`);
		else if (result.ms > before.ms * LIVE_BUDGET) {
			failures.push(`live.${name}.ms: ${result.ms} > ${before.ms} x ${LIVE_BUDGET}`);
		}
	}
	return failures;
}

function table(metrics: Metrics): string {
	const rows: [string, string][] = [];
	for (const [key, value] of Object.entries(metrics)) {
		if (key !== "live") rows.push([key, String(value)]);
	}
	for (const [name, r] of Object.entries(metrics.live ?? {})) {
		const detail = r.ms === null ? `failed (exit ${r.exit})` : `${r.ms} ms`;
		rows.push([`live ${name}`, `${detail}, ${r.items ?? "?"} items`]);
	}
	const width = Math.max(...rows.map(([k]) => k.length));
	return rows.map(([k, v]) => `${k.padEnd(width)}  ${v}`).join("\n");
}

function parseArgs(argv: string[]) {
	const args = { runs: 20, build: true, live: false, update: false };
	for (let i = 0; i < argv.length; i++) {
		const arg = argv[i];
		if (arg === "--no-build") args.build = false;
		else if (arg === "--live") args.live = true;
		else if (arg === "--update") args.update = true;
		else if (arg === "--runs") {
			const value = argv[++i];
			if (value === undefined) usage(`${arg} needs a value`);
			args.runs = Number(value);
			if (!Number.isInteger(args.runs) || args.runs < 1) usage("--runs needs a positive integer");
		} else usage(`unknown argument: ${arg}`);
	}
	return args;
}

function main(): void {
	const args = parseArgs(process.argv.slice(2));
	const baseline = readBaseline(BASELINE);
	const metrics = measure(args);

	if (process.stdout.isTTY) console.log(table(metrics));
	else console.log(JSON.stringify(metrics));

	if (args.update) {
		// Keep baseline values this run did not measure (binary with --no-build, live without --live).
		const merged: Metrics = { ...baseline, ...metrics };
		if (baseline?.live || metrics.live) merged.live = { ...baseline?.live, ...metrics.live };
		writeFileSync(BASELINE, `${JSON.stringify(merged, null, "\t")}\n`);
		log(`baseline updated: ${BASELINE}`);
		return;
	}
	if (!baseline) {
		log(`no baseline at ${BASELINE}, budgets skipped`);
		return;
	}
	const failures = checkBudgets(metrics, baseline);
	for (const failure of failures) log(`over budget ${failure}`);
	if (failures.length) process.exit(1);
}

main();
