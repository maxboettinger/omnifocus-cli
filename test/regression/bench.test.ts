import { afterEach, beforeEach, expect, test } from "bun:test";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// scripts/bench.ts resolves everything from its own folder, so a copy in a temp tree with a stub
// CLI runs for real without touching the repository baseline or starting this suite again.
let dir: string;
let baseline: string;

beforeEach(() => {
	dir = mkdtempSync(join(tmpdir(), "of-bench-test-"));
	mkdirSync(join(dir, "scripts"));
	mkdirSync(join(dir, "src/jxa"), { recursive: true });
	copyFileSync(join(import.meta.dir, "../../scripts/bench.ts"), join(dir, "scripts/bench.ts"));
	writeFileSync(join(dir, "src/index.ts"), "");
	writeFileSync(join(dir, "src/jxa/bridge.js"), "var a = 1;\n");
	baseline = join(dir, "scripts/bench-baseline.json");
});

afterEach(() => rmSync(dir, { recursive: true, force: true }));

function bench(...args: string[]) {
	return Bun.spawnSync(
		[process.execPath, join(dir, "scripts/bench.ts"), "--no-build", "--runs", "1", ...args],
		{ stdout: "pipe", stderr: "pipe" },
	);
}

test("an unreadable baseline fails the run and --update leaves it alone", () => {
	const corrupt = '<<<<<<< HEAD\n{ "live": {} }\n';
	writeFileSync(baseline, corrupt);
	expect(bench().exitCode).not.toBe(0);
	expect(bench("--update").exitCode).not.toBe(0);
	expect(readFileSync(baseline, "utf-8")).toBe(corrupt);
});

test("--baseline is not an option", () => {
	const proc = bench("--baseline", join(dir, "other.json"));
	expect(proc.exitCode).toBe(2);
	expect(proc.stderr.toString()).toContain("unknown argument: --baseline");
});
