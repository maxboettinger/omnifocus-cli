/**
 * Integration tests — verify CLI commands parse correctly and call
 * the right client methods with the right arguments.
 *
 * These mock the OmniFocusClient to test the full command → service → output flow
 * without requiring OmniFocus to be running.
 */

import { describe, expect, mock, test } from "bun:test";
import { assignShortIds } from "../../src/core/short-ids.js";
import { createMockClient } from "../fixtures/mock-client.js";
import { MOCK_TASK, successResponse } from "../fixtures/mock-responses.js";
import { asTerminal, useTempShortIdCache } from "../helpers/env.js";
import { runCommand, runCommandWithStdin } from "../helpers/run.js";

useTempShortIdCache();

// ── Task commands ───────────────────────────────────────────────────────────

describe("task commands", () => {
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
		const { stderr } = await asTerminal(() => runCommand(["task", "add", "Buy groceries"], c));
		expect(stderr.some((line) => line.includes("Partial apply warning:"))).toBeTrue();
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
	test("inbox process --delete without --confirm exits with error", async () => {
		const c = createMockClient();
		const { stderr, exitCode } = await runCommand(["inbox", "process", "inbox-1", "--delete"], c);
		expect(c.processInbox).not.toHaveBeenCalled();
		expect(exitCode).toBe(1);
		expect(stderr.some((line) => line.includes("--confirm"))).toBeTrue();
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

// ── Limit notices ───────────────────────────────────────────────────────────

test.each([
	["inbox list", "listInbox"],
	["task list", "listTasks"],
	["task search test", "searchTasks"],
	["tag tasks urgent", "listTasksByTag"],
] as const)("a filled limit warns on stderr: %s", async (command, method) => {
	const c = createMockClient();
	const tasks = [MOCK_TASK, { ...MOCK_TASK, id: "task-2" }];
	(c[method] as ReturnType<typeof mock>).mockImplementation(() =>
		Promise.resolve(successResponse(tasks)),
	);
	const { stdout, stderr } = await runCommand([...command.split(" "), "--limit", "2", "--json"], c);
	// stdout stays a clean JSON array; the notice goes to stderr
	expect(JSON.parse(stdout.join("\n"))).toHaveLength(2);
	expect(stderr.some((line) => line.includes("--limit"))).toBeTrue();
});

// ── Task search by id ───────────────────────────────────────────────────────

describe("task search --id", () => {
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

// ── Short ID display in human output ────────────────────────────────────────

describe("short id display", () => {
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
		const { stdout } = await asTerminal(() => runCommand(["forecast"], client));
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
		const { stdout } = await asTerminal(() => runCommand(["collect"], client));
		expect(stdout[0]).toStartWith("1  Done one");
		expect(stdout[1]).toStartWith("2  Done two");
	});

	test("task complete confirmation shows an existing short id", async () => {
		assignShortIds([MOCK_TASK.id]);
		const { stdout } = await asTerminal(() => runCommand(["task", "complete", "1"]));
		expect(stdout.join("\n")).toContain(`Completed: ${MOCK_TASK.name} (1)`);
	});
});

describe("bulk commands", () => {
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
