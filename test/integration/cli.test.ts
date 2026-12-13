/**
 * Integration tests — verify CLI commands parse correctly and call
 * the right client methods with the right arguments.
 *
 * These mock the OmniFocusClient to test the full command → service → output flow
 * without requiring OmniFocus to be running.
 */

import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { assignShortIds } from "../../src/core/short-ids.js";
import type { OmniFocusClient } from "../../src/core/types.js";
import { createMockClient } from "../fixtures/mock-client.js";
import { MOCK_TASK, successResponse } from "../fixtures/mock-responses.js";
import { withStreamTTY } from "../helpers/env.js";
import { runCommand, runCommandWithStdin } from "../helpers/run.js";

// ── Task commands ───────────────────────────────────────────────────────────

describe("task commands", () => {
	test("task notification add calls addTaskNotification", async () => {
		const { client } = await runCommand([
			"task",
			"notification",
			"add",
			"--id",
			"task-abc123",
			"--kind",
			"absolute",
			"--at",
			"2026-03-05T09:00",
			"--repeat",
			"1h",
			"--json",
		]);
		expect(client.addTaskNotification).toHaveBeenCalledTimes(1);
		const call = (client.addTaskNotification as ReturnType<typeof mock>).mock.calls[0] as [
			Record<string, unknown>,
		];
		expect(call[0]).toMatchObject({
			id: "task-abc123",
			kind: "absolute",
			at: "2026-03-05T09:00",
			repeatSeconds: 3600,
		});
	});

	test("task notification update calls updateTaskNotification", async () => {
		const { client } = await runCommand([
			"task",
			"notification",
			"update",
			"--id",
			"task-abc123",
			"--notification-id",
			"notif-1",
			"--repeat",
			"clear",
			"--json",
		]);
		expect(client.updateTaskNotification).toHaveBeenCalledTimes(1);
		const call = (client.updateTaskNotification as ReturnType<typeof mock>).mock.calls[0] as [
			Record<string, unknown>,
		];
		expect(call[0]).toMatchObject({
			id: "task-abc123",
			notificationId: "notif-1",
			repeatSeconds: "clear",
		});
	});

	test("task notification add validates kind-specific required fields", async () => {
		const c = createMockClient();
		const { exitCode } = await runCommand(
			["task", "notification", "add", "--kind", "absolute", "--json"],
			c,
		);
		expect(c.addTaskNotification).not.toHaveBeenCalled();
		expect(exitCode).toBe(1);
	});

	test("task notification update requires at least one mutation flag", async () => {
		const c = createMockClient();
		const { exitCode } = await runCommand(
			[
				"task",
				"notification",
				"update",
				"--id",
				"task-abc123",
				"--notification-id",
				"notif-1",
				"--json",
			],
			c,
		);
		expect(c.updateTaskNotification).not.toHaveBeenCalled();
		expect(exitCode).toBe(1);
	});

	test("task add in human mode surfaces partial-apply warnings", async () => {
		const originalIsTTY = process.stdout.isTTY;
		Object.defineProperty(process.stdout, "isTTY", {
			value: true,
			configurable: true,
		});

		try {
			const c = createMockClient();
			c.createTask = mock(() =>
				Promise.resolve(
					successResponse({
						id: MOCK_TASK.id,
						name: MOCK_TASK.name,
						task: MOCK_TASK,
						warnings: ['tag failed (missing): Tag not found: "missing"'],
					}),
				),
			);
			const { stderr } = await runCommand(["task", "add", "Buy groceries"], c);
			expect(stderr.some((line) => line.includes("Partial apply warning:"))).toBeTrue();
		} finally {
			Object.defineProperty(process.stdout, "isTTY", {
				value: originalIsTTY,
				configurable: true,
			});
		}
	});

	test("task add --parent resolves a short id alias to parentId", async () => {
		const alias = String(assignShortIds(["real-parent-id"]).get("real-parent-id"));
		const { client } = await runCommand(["task", "add", "Buy milk", "--parent", alias, "--json"]);
		const call = (client.createTask as ReturnType<typeof mock>).mock.calls[0] as [
			Record<string, unknown>,
		];
		expect(call[0]).toMatchObject({ parentId: "real-parent-id", parent: undefined });
	});
});

// ── Inbox commands ──────────────────────────────────────────────────────────

describe("inbox commands", () => {
	test("inbox add in human mode does not print undefined", async () => {
		const { stdout } = await withStreamTTY(process.stdout, true, () =>
			runCommand(["inbox", "add", "Quick note"]),
		);
		expect(stdout.some((line) => line.includes("undefined"))).toBeFalse();
	});

	test("inbox process-many calls processInbox for each stdin item", async () => {
		const c = createMockClient();
		await runCommandWithStdin(
			["inbox", "process-many", "--json"],
			JSON.stringify([
				{ id: "inbox-1", project: "Errands", tags: ["errand"] },
				{ id: "inbox-2", complete: true },
			]),
			c,
		);

		expect(c.processInbox).toHaveBeenCalledTimes(2);
		const calls = (c.processInbox as ReturnType<typeof mock>).mock.calls as [
			Record<string, unknown>,
		][];
		expect(calls).toHaveLength(2);
		const firstCall = calls.at(0);
		const secondCall = calls.at(1);
		if (!firstCall || !secondCall) {
			throw new Error("Expected exactly two processInbox calls");
		}
		expect(firstCall[0]).toMatchObject({
			id: "inbox-1",
			project: "Errands",
			tags: ["errand"],
		});
		expect(secondCall[0]).toMatchObject({ id: "inbox-2", complete: true });
		// confirm provenance is the --confirm flag only; without it every item is forced false.
		expect(firstCall[0].confirm).toBe(false);
		expect(secondCall[0].confirm).toBe(false);
	});

	test("inbox list warns on stderr when the limit is filled", async () => {
		const c = createMockClient();
		const tasks = [MOCK_TASK, { ...MOCK_TASK, id: "task-2" }];
		(c.listInbox as ReturnType<typeof mock>).mockImplementation(() =>
			Promise.resolve(successResponse(tasks)),
		);
		const { stdout, stderr } = await runCommand(["inbox", "list", "--limit", "2", "--json"], c);
		// stdout stays a clean JSON array; the notice goes to stderr
		expect(JSON.parse(stdout.join("\n"))).toHaveLength(2);
		expect(stderr.some((line) => line.includes("--limit"))).toBeTrue();
	});

	test("inbox process --delete without --confirm exits with error", async () => {
		const c = createMockClient();
		const { stderr, exitCode } = await runCommand(["inbox", "process", "inbox-1", "--delete"], c);
		expect(c.processInbox).not.toHaveBeenCalled();
		expect(exitCode).toBe(1);
		expect(stderr.some((line) => line.includes("--confirm"))).toBeTrue();
	});

	test("inbox process --delete --confirm calls processInbox with confirm: true", async () => {
		const { client } = await runCommand([
			"inbox",
			"process",
			"inbox-1",
			"--delete",
			"--confirm",
			"--json",
		]);
		expect(client.processInbox).toHaveBeenCalledTimes(1);
		const call = (client.processInbox as ReturnType<typeof mock>).mock.calls[0] as [
			Record<string, unknown>,
		];
		expect(call[0]).toMatchObject({ id: "inbox-1", delete: true, confirm: true });
	});

	test("inbox process --delete --dry-run without --confirm still calls processInbox", async () => {
		const { client } = await runCommand([
			"inbox",
			"process",
			"inbox-1",
			"--delete",
			"--dry-run",
			"--json",
		]);
		expect(client.processInbox).toHaveBeenCalledTimes(1);
		const call = (client.processInbox as ReturnType<typeof mock>).mock.calls[0] as [
			Record<string, unknown>,
		];
		expect(call[0]).toMatchObject({ id: "inbox-1", delete: true, dryRun: true });
	});

	test("inbox process-many with delete item and no --confirm exits with error", async () => {
		const c = createMockClient();
		const { stderr, exitCode } = await runCommandWithStdin(
			["inbox", "process-many"],
			JSON.stringify([
				{ id: "inbox-1", project: "Errands" },
				{ id: "inbox-2", delete: true },
			]),
			c,
		);
		expect(c.processInbox).not.toHaveBeenCalled();
		expect(exitCode).toBe(1);
		expect(stderr.some((line) => line.includes("--confirm"))).toBeTrue();
	});

	test("inbox process-many with delete item and --confirm processes items", async () => {
		const c = createMockClient();
		await runCommandWithStdin(
			["inbox", "process-many", "--confirm", "--json"],
			JSON.stringify([
				{ id: "inbox-1", project: "Errands" },
				{ id: "inbox-2", delete: true },
			]),
			c,
		);

		expect(c.processInbox).toHaveBeenCalledTimes(2);
		const calls = (c.processInbox as ReturnType<typeof mock>).mock.calls as [
			Record<string, unknown>,
		][];
		// Every item's confirm is overwritten from the --confirm flag, regardless of
		// whether that item itself has delete: true.
		expect(calls[0]?.[0]).toMatchObject({ id: "inbox-1", project: "Errands", confirm: true });
		expect(calls[1]?.[0]).toMatchObject({ id: "inbox-2", delete: true, confirm: true });
	});

	test("inbox process-many stdin delete:1 with confirm:true bypass attempt is blocked without --confirm", async () => {
		const c = createMockClient();
		const { stderr, exitCode } = await runCommandWithStdin(
			["inbox", "process-many"],
			JSON.stringify([{ id: "x", delete: 1, confirm: true }]),
			c,
		);
		expect(c.processInbox).not.toHaveBeenCalled();
		expect(exitCode).toBe(1);
		expect(stderr.some((line) => line.includes("--confirm"))).toBeTrue();
	});

	test("inbox process-many strips stdin-supplied confirm when --confirm is not passed", async () => {
		const c = createMockClient();
		await runCommandWithStdin(
			["inbox", "process-many", "--json"],
			JSON.stringify([{ id: "x", confirm: true, project: "Errands" }]),
			c,
		);

		expect(c.processInbox).toHaveBeenCalledTimes(1);
		const call = (c.processInbox as ReturnType<typeof mock>).mock.calls[0] as [
			Record<string, unknown>,
		];
		expect(call[0].confirm).not.toBe(true);
		expect(call[0]).toMatchObject({ id: "x", project: "Errands", confirm: false });
	});

	test("inbox process-many with --confirm forwards truthy non-boolean delete as confirm: true", async () => {
		const c = createMockClient();
		await runCommandWithStdin(
			["inbox", "process-many", "--confirm", "--json"],
			JSON.stringify([{ id: "x", delete: 1 }]),
			c,
		);

		expect(c.processInbox).toHaveBeenCalledTimes(1);
		const call = (c.processInbox as ReturnType<typeof mock>).mock.calls[0] as [
			Record<string, unknown>,
		];
		expect(call[0]).toMatchObject({ id: "x", delete: 1, confirm: true });
	});
});

describe("task list limit notice", () => {
	test("task list warns on stderr when the limit is filled", async () => {
		const c = createMockClient();
		(c.listTasks as ReturnType<typeof mock>).mockImplementation(() =>
			Promise.resolve(successResponse([MOCK_TASK])),
		);
		const { stderr } = await runCommand(["task", "list", "--limit", "1", "--json"], c);
		expect(stderr.some((line) => line.includes("--limit"))).toBeTrue();
	});
});

// ── Task search by id ───────────────────────────────────────────────────────

describe("task search --id", () => {
	test("looks the task up by id instead of searching", async () => {
		const { client, stdout } = await runCommand([
			"task",
			"search",
			"--id",
			"eQxJnR5YSeK",
			"--json",
		]);
		expect(client.searchTasks).not.toHaveBeenCalled();
		expect(client.getTask).toHaveBeenCalledTimes(1);
		const [query] = (client.getTask as ReturnType<typeof mock>).mock.calls[0] as [string];
		expect(query).toBe("eQxJnR5YSeK");
		expect(JSON.parse(stdout.join("\n"))).toEqual([MOCK_TASK]);
	});

	test("rejects --id combined with a query", async () => {
		const { client, stderr, exitCode } = await runCommand([
			"task",
			"search",
			"groceries",
			"--id",
			"eQxJnR5YSeK",
			"--json",
		]);
		expect(client.getTask).not.toHaveBeenCalled();
		expect(client.searchTasks).not.toHaveBeenCalled();
		expect(exitCode).toBe(1);
		expect(stderr.join("\n")).toContain("--id");
	});

	test("rejects a call with neither a query nor --id", async () => {
		const { client, stderr, exitCode } = await runCommand(["task", "search", "--json"]);
		expect(client.searchTasks).not.toHaveBeenCalled();
		expect(exitCode).toBe(1);
		expect(stderr.join("\n")).toContain("--id");
	});

	test("prints no limit notice for a single-task id lookup", async () => {
		const { stderr } = await runCommand([
			"task",
			"search",
			"--id",
			"eQxJnR5YSeK",
			"--limit",
			"1",
			"--json",
		]);
		expect(stderr.join("\n")).not.toContain("limit");
	});
});

// ── Task search limit notice ────────────────────────────────────────────────

describe("task search limit notice", () => {
	test("task search warns on stderr when the limit is filled", async () => {
		const c = createMockClient();
		const tasks = Array.from({ length: 50 }, (_, i) => ({
			...MOCK_TASK,
			id: `task-${i}`,
		}));
		(c.searchTasks as ReturnType<typeof mock>).mockImplementation(() =>
			Promise.resolve(successResponse(tasks)),
		);
		const { stdout, stderr } = await runCommand(
			["task", "search", "test", "--limit", "50", "--json"],
			c,
		);
		expect(JSON.parse(stdout.join("\n"))).toHaveLength(50);
		expect(stderr.some((line) => line.includes("--limit"))).toBeTrue();
	});
});

// ── Tag tasks limit notice ──────────────────────────────────────────────────

describe("tag tasks limit notice", () => {
	test("tag tasks warns on stderr when the limit is filled", async () => {
		const c = createMockClient();
		const tasks = Array.from({ length: 50 }, (_, i) => ({
			...MOCK_TASK,
			id: `task-${i}`,
		}));
		(c.listTasksByTag as ReturnType<typeof mock>).mockImplementation(() =>
			Promise.resolve(successResponse(tasks)),
		);
		const { stdout, stderr } = await runCommand(
			["tag", "tasks", "urgent", "--limit", "50", "--json"],
			c,
		);
		expect(JSON.parse(stdout.join("\n"))).toHaveLength(50);
		expect(stderr.some((line) => line.includes("--limit"))).toBeTrue();
	});
});

// ── Task delete command ─────────────────────────────────────────────────────

describe("task delete command", () => {
	test("task delete without --confirm exits with error", async () => {
		const c = createMockClient();
		const { stderr, exitCode } = await runCommand(["task", "delete", "Buy groceries"], c);
		expect(c.deleteTask).not.toHaveBeenCalled();
		expect(exitCode).toBe(1);
		expect(stderr.some((line) => line.includes("--confirm"))).toBeTrue();
	});
});

// ── Short ID references ─────────────────────────────────────────────────────

describe("short id references", () => {
	let savedCachePath: string | undefined;
	let cachePath: string;
	const cacheDirs: string[] = [];

	beforeEach(() => {
		savedCachePath = process.env.OF_SHORT_ID_CACHE;
		const dir = mkdtempSync(join(tmpdir(), "of-cli-short-ids-"));
		cacheDirs.push(dir);
		cachePath = join(dir, "short-ids.json");
		process.env.OF_SHORT_ID_CACHE = cachePath;
	});

	afterEach(() => {
		process.env.OF_SHORT_ID_CACHE = savedCachePath;
		for (const dir of cacheDirs.splice(0)) {
			rmSync(dir, { recursive: true, force: true });
		}
	});

	function seed(...ofIds: string[]): void {
		assignShortIds(ofIds, { cachePath });
	}

	function firstCall(fn: unknown): unknown[] {
		return (fn as ReturnType<typeof mock>).mock.calls[0] as unknown[];
	}

	test("task complete resolves a numeric short id to the OmniFocus id", async () => {
		seed("ofIdAAAAAAA");
		const { client } = await runCommand(["task", "complete", "1", "--json"]);
		const [query, opts] = firstCall(client.completeTask);
		expect(query).toBe("1");
		expect((opts as Record<string, unknown>).id).toBe("ofIdAAAAAAA");
	});

	test("task complete leaves an unknown number as a name query", async () => {
		const { client } = await runCommand(["task", "complete", "99", "--json"]);
		const [query, opts] = firstCall(client.completeTask);
		expect(query).toBe("99");
		expect((opts as Record<string, unknown>).id).toBeUndefined();
	});

	test("task complete leaves a name query untouched", async () => {
		seed("ofIdAAAAAAA");
		const { client } = await runCommand(["task", "complete", "Buy milk", "--json"]);
		const [query, opts] = firstCall(client.completeTask);
		expect(query).toBe("Buy milk");
		expect((opts as Record<string, unknown>).id).toBeUndefined();
	});

	test("task complete lets an explicit --id win over the alias", async () => {
		seed("ofIdAAAAAAA");
		const { client } = await runCommand(["task", "complete", "1", "--id", "explicit-id", "--json"]);
		const [, opts] = firstCall(client.completeTask);
		expect((opts as Record<string, unknown>).id).toBe("explicit-id");
	});
});

// ── Short ID display in human output ────────────────────────────────────────

describe("short id display", () => {
	let savedCachePath: string | undefined;
	let cachePath: string;
	const cacheDirs: string[] = [];

	beforeEach(() => {
		savedCachePath = process.env.OF_SHORT_ID_CACHE;
		const dir = mkdtempSync(join(tmpdir(), "of-cli-short-id-display-"));
		cacheDirs.push(dir);
		cachePath = join(dir, "short-ids.json");
		process.env.OF_SHORT_ID_CACHE = cachePath;
	});

	afterEach(() => {
		process.env.OF_SHORT_ID_CACHE = savedCachePath;
		for (const dir of cacheDirs.splice(0)) {
			rmSync(dir, { recursive: true, force: true });
		}
	});

	async function runHuman(
		argv: string[],
		client?: OmniFocusClient,
	): Promise<{ client: OmniFocusClient; stdout: string[]; stderr: string[] }> {
		const savedNoColor = process.env.NO_COLOR;
		process.env.NO_COLOR = "1";
		const original = Object.getOwnPropertyDescriptor(process.stdout, "isTTY");
		Object.defineProperty(process.stdout, "isTTY", { value: true, configurable: true });
		try {
			return await runCommand(argv, client);
		} finally {
			if (original) Object.defineProperty(process.stdout, "isTTY", original);
			else Reflect.deleteProperty(process.stdout, "isTTY");
			if (savedNoColor === undefined) Reflect.deleteProperty(process.env, "NO_COLOR");
			else process.env.NO_COLOR = savedNoColor;
		}
	}

	test("forecast prefixes bucket tasks with short ids", async () => {
		const client = createMockClient();
		const payload = {
			meta: {
				generatedAt: "2026-08-31T08:00:00.000Z",
				today: "2026-08-31",
				upcomingDays: 3,
				totalEstimatedMinutes: 30,
				counts: {
					overdue: 1,
					dueToday: 1,
					plannedToday: 0,
					deferredToday: 0,
					flagged: 0,
					upcoming: 0,
					availableNext: 0,
				},
				dragAlerts: [],
			},
			overdue: [{ ...MOCK_TASK, id: "ofIdAAAAAAA", name: "Overdue thing", flagged: false }],
			due_today: [{ ...MOCK_TASK, id: "ofIdBBBBBBB", name: "Due thing", flagged: false }],
			planned_today: [],
			deferred_today: [],
			flagged: [],
			upcoming: [],
			available_next: [],
		};
		(client.forecast as ReturnType<typeof mock>).mockImplementation(() =>
			Promise.resolve(successResponse(payload)),
		);
		const { stdout } = await runHuman(["forecast"], client);
		const text = stdout.join("\n");
		expect(text).toContain("  1  Overdue thing");
		expect(text).toContain("  2  Due thing");
	});

	test("collect prefixes completed tasks with short ids", async () => {
		const client = createMockClient();
		const payload = [
			{
				omnifocus_id: "ofIdAAAAAAA",
				name: "Done one",
				project: "P",
				completion_date: "2026-08-30T10:00:00.000Z",
				tags: [],
				estimated_minutes: null,
				note: "",
			},
			{
				omnifocus_id: "ofIdBBBBBBB",
				name: "Done two",
				project: "",
				completion_date: "2026-08-30T11:00:00.000Z",
				tags: [],
				estimated_minutes: null,
				note: "",
			},
		];
		(client.collectCompleted as ReturnType<typeof mock>).mockImplementation(() =>
			Promise.resolve(successResponse(payload)),
		);
		const { stdout } = await runHuman(["collect"], client);
		expect(stdout[0]).toStartWith("1  Done one");
		expect(stdout[1]).toStartWith("2  Done two");
	});

	test("task complete confirmation shows an existing short id", async () => {
		assignShortIds([MOCK_TASK.id], { cachePath });
		const { stdout } = await runHuman(["task", "complete", "1"]);
		expect(stdout.join("\n")).toContain(`Completed: ${MOCK_TASK.name} (1)`);
	});

	test("task delete confirmation shows an existing short id but mints none", async () => {
		const { stdout } = await runHuman(["task", "delete", MOCK_TASK.name, "--confirm"]);
		// No alias existed, so none is shown (and none is minted for a deleted task).
		expect(stdout.join("\n")).toContain(`Deleted: ${MOCK_TASK.name}`);
		expect(stdout.join("\n")).not.toContain("(1)");
	});

	test("task update prints the task name, not the raw OmniFocus id", async () => {
		const { stdout } = await runHuman(["task", "update", MOCK_TASK.name, "--due", "2026-03-10"]);
		expect(stdout.join("\n")).toContain(`Updated task: ${MOCK_TASK.name}`);
		expect(stdout.join("\n")).not.toContain(`Updated task: ${MOCK_TASK.id}`);
	});
});

describe("bulk commands", () => {
	test("bulk add validates names, then calls bulkCreate with the array", async () => {
		const { client } = await runCommandWithStdin(
			["bulk", "add", "--json"],
			'[{"name":"A"},{"name":"B"}]',
		);
		expect(client.bulkCreate).toHaveBeenCalledWith([{ name: "A" }, { name: "B" }]);
	});

	test("bulk add rejects an item without a name before calling the client", async () => {
		const { client, stderr, exitCode } = await runCommandWithStdin(
			["bulk", "add", "--json"],
			'[{"name":"A"},{}]',
		);
		expect(client.bulkCreate).not.toHaveBeenCalled();
		expect(stderr.join("\n")).toContain("Task at index 1 is missing required field 'name'");
		expect(exitCode).toBe(1);
	});
});
