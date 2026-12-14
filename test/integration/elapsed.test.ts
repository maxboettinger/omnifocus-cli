/** Capture the real entry point, including spinner cleanup and stderr ordering. */

import { beforeAll, describe, expect, test } from "bun:test";
import { chmodSync } from "node:fs";
import { join } from "node:path";
import {
	MOCK_STATS,
	MOCK_TASK,
	errorResponse,
	successResponse,
} from "../fixtures/mock-responses.js";
import { useTempShortIdCache } from "../helpers/env.js";

const ENTRY = join(import.meta.dir, "../../src/index.ts");
const STUB = join(import.meta.dir, "../fixtures/bridge-stub.ts");
const ELAPSED = /(?:\d+m \d+s|\d+ms|\d+\.\ds)$/;
const completion = { id: MOCK_TASK.id, name: MOCK_TASK.name, action: "completed" };

function response(data: unknown) {
	return { OF_STUB_RESPONSE: JSON.stringify(successResponse(data)) };
}

useTempShortIdCache();

beforeAll(() => chmodSync(STUB, 0o755));

function cliEnv(extra: Record<string, string>): Record<string, string | undefined> {
	return {
		...process.env,
		CI: undefined,
		FORCE_COLOR: undefined,
		NO_COLOR: "1",
		TERM: "xterm-256color",
		OF_BRIDGE_BIN: STUB,
		OF_STUB_STDERR: undefined,
		OF_STUB_RESPONSE: undefined,
		...extra,
	};
}

/** Run `of <argv>` in a pseudo-terminal and return the lines it left on screen. */
async function runInTerminal(argv: readonly string[], env: Record<string, string> = {}) {
	const decoder = new TextDecoder();
	let output = "";
	const closed = Promise.withResolvers<void>();
	const proc = Bun.spawn(["bun", ENTRY, ...argv], {
		env: cliEnv(env),
		terminal: {
			cols: 200,
			data: (_terminal, chunk) => {
				output += decoder.decode(chunk, { stream: true });
			},
			exit: () => closed.resolve(),
		},
	});
	const exitCode = await proc.exited;
	await closed.promise;
	proc.terminal?.close();
	// A spinner erases its line before the first result.
	const lines = output
		.trimEnd()
		.split(/\r?\n/)
		.map((line) => line.split("\x1b[0K").at(-1) ?? "");
	return { exitCode, lines };
}

describe("elapsed time", () => {
	test("joins the count before the limit notice without repeating it", async () => {
		const { lines, exitCode } = await runInTerminal(
			["inbox", "list", "--limit", "2"],
			response([MOCK_TASK, { ...MOCK_TASK, id: "task-b", name: "Return books" }]),
		);
		expect(exitCode).toBe(0);
		expect(lines.at(-1)).toContain("limit reached");
		expect(lines.at(-2)?.replace(ELAPSED, "TIME")).toBe("2 tasks · TIME");
		expect(lines.filter((line) => line.includes("2 tasks") || ELAPSED.test(line))).toHaveLength(1);
	});

	test.each([
		{ args: ["task", "list"], data: [], footer: "No tasks found." },
		{ args: ["task", "show", "milk"], data: MOCK_TASK, footer: "1 task" },
		{ args: ["t", "c", "milk"], data: completion, footer: "1 task completed" },
		{ args: ["task", "complete", "milk", "books"], data: completion, footer: "2 tasks completed" },
		{
			args: ["task", "notification", "list", "milk"],
			data: { taskName: "Milk", notifications: MOCK_TASK.notifications },
			footer: "1 notification",
		},
		{ args: ["stats"], data: MOCK_STATS, footer: "500 tasks · 25 projects" },
		{ args: ["completion", "fish"], data: null, footer: "fish completions generated" },
	])("shows a single grey summary for $args", async ({ args, data, footer }) => {
		const { lines, exitCode } = await runInTerminal(args, response(data));
		expect(exitCode).toBe(0);
		expect(lines.filter((line) => ELAPSED.test(line))).toHaveLength(1);
		expect(lines.at(-1)?.replace(ELAPSED, "TIME")).toBe(`${footer} · TIME`);
	});

	test("keeps a short error and its time together", async () => {
		const { exitCode, lines } = await runInTerminal(["inbox", "list"], {
			OF_STUB_STDERR: "stub failure",
		});
		expect(exitCode).toBe(1);
		expect(lines.at(-1)?.replace(ELAPSED, "TIME")).toEndWith("stub failure · TIME");
	});

	test("summarizes failed references once after all errors", async () => {
		const { exitCode, lines } = await runInTerminal(["task", "complete", "a", "b"], {
			OF_STUB_RESPONSE: JSON.stringify(errorResponse("Task not found")),
		});
		expect(exitCode).toBe(1);
		expect(lines.filter((line) => ELAPSED.test(line))).toHaveLength(1);
		expect(lines.at(-1)?.replace(ELAPSED, "TIME")).toBe("0 tasks completed, 2 failed · TIME");
	});

	test("dims the entire summary without a red stderr prefix", async () => {
		const { lines } = await runInTerminal(["task", "list"], {
			...response([MOCK_TASK]),
			NO_COLOR: "",
		});
		const last = lines.at(-1) ?? "";
		expect(last.replace(/\d+ms|\d+\.\ds/, "TIME")).toBe("\x1b[2m1 task · TIME\x1b[0m");
	});

	test("preserves JSON on a terminal", async () => {
		const { exitCode, lines } = await runInTerminal(
			["--json", "task", "list"],
			response([MOCK_TASK]),
		);
		expect(exitCode).toBe(0);
		expect(JSON.parse(lines.join("\n"))).toEqual([MOCK_TASK]);
	});

	test("is absent when no command ran", async () => {
		const { exitCode, lines } = await runInTerminal(["--version"]);
		expect(exitCode).toBe(0);
		expect(lines).toHaveLength(1);
	});

	test("is absent when the output is piped", () => {
		const { stderr } = Bun.spawnSync(["bun", ENTRY, "completion", "fish"], { env: cliEnv({}) });
		expect(stderr.toString()).toBe("");
	});
});
