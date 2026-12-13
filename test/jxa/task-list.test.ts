/**
 * Regression tests for ops["task.list"] in src/jxa/bridge.js, run against
 * a stubbed OmniFocus document via the bridge harness.
 */

import { describe, expect, test } from "bun:test";
import { jxaTask, makeElementArray, runBridge } from "./bridge-harness.js";

function names(response: { data?: unknown }): string[] {
	return (response.data as Array<{ name: string }>).map((t) => t.name);
}

describe("task.list non-inbox filters", () => {
	const yesterday = new Date(Date.now() - 86400000);
	const tomorrow = new Date(Date.now() + 86400000);
	const nextWeek = new Date(Date.now() + 7 * 86400000);
	const doc = {
		flattenedTasks: makeElementArray([
			jxaTask("done", { completed: true, flagged: true }),
			jxaTask("overdue-task", { dueDate: yesterday }),
			jxaTask("due-soon-task", { dueDate: tomorrow, flagged: true }),
			jxaTask("later-task", { dueDate: nextWeek, blocked: true }),
			jxaTask("free-task"),
		]),
	};

	test.each([
		[
			"overdue returns only incomplete tasks due in the past",
			{ filter: "overdue" },
			["overdue-task"],
		],
		["due-soon returns tasks due within three days", { filter: "due-soon" }, ["due-soon-task"]],
		["flagged skips completed tasks", { filter: "flagged" }, ["due-soon-task"]],
		[
			"available excludes blocked tasks",
			{ filter: "available" },
			["overdue-task", "due-soon-task", "free-task"],
		],
		["all respects limit", { filter: "all", limit: 2 }, ["overdue-task", "due-soon-task"]],
	])("filter %s", (_case, params, expected) => {
		const response = runBridge(doc, "task.list", params);
		expect(response.ok).toBe(true);
		expect(names(response)).toEqual(expected);
	});

	test("unknown filter fails even when no tasks match", () => {
		const response = runBridge({ flattenedTasks: makeElementArray([]) }, "task.list", {
			filter: "bogus",
		});
		expect(response.ok).toBe(false);
		expect(response.error).toContain("Unknown filter");
	});
});

describe("task.list status flags", () => {
	test("reports a task's own dropped state and the one it inherits", () => {
		const doc = {
			flattenedTasks: makeElementArray([
				jxaTask("in-dropped-project", { effectivelyDropped: true }),
				jxaTask("dropped-itself", { dropped: true }),
				jxaTask("in-done-project", { effectivelyCompleted: true }),
			]),
		};
		const response = runBridge(doc, "task.list", { filter: "all" });
		expect(response.ok).toBe(true);
		expect(response.data).toMatchObject([
			{ name: "in-dropped-project", dropped: false, effectivelyDropped: true },
			{ name: "dropped-itself", dropped: true },
			{ name: "in-done-project", effectivelyCompleted: true },
		]);
	});

	test("defaults the status flags to false when OmniFocus withholds them", () => {
		const doc = { flattenedTasks: makeElementArray([jxaTask("plain")]) };
		const response = runBridge(doc, "task.list", { filter: "all" });
		expect(response.ok).toBe(true);
		expect(response.data).toMatchObject([
			{ dropped: false, effectivelyCompleted: false, effectivelyDropped: false },
		]);
	});
});

describe("task.list inbox filter", () => {
	// OmniFocus keeps completed tasks in inboxTasks until cleanup, ordered
	// oldest-first — a real inbox routinely starts with hundreds of them.
	const entries = [
		...Array.from({ length: 8 }, (_, i) => jxaTask(`done-${i}`, { completed: true })),
		...Array.from({ length: 4 }, (_, i) => jxaTask(`open-${i}`)),
	];
	const doc = { inboxTasks: makeElementArray(entries) };

	test("marks a dropped inbox task instead of passing it off as active", () => {
		const dropped = { ...jxaTask("dropped-item"), dropped: true };
		const response = runBridge({ inboxTasks: makeElementArray([dropped]) }, "task.list", {
			filter: "inbox",
		});
		expect(response.ok).toBe(true);
		expect(response.data).toMatchObject([
			{ name: "dropped-item", dropped: true, effectivelyDropped: true },
		]);
	});

	// The limit caps returned results, not the scan window.
	test.each([
		[5, ["open-0", "open-1", "open-2", "open-3"]],
		[2, ["open-0", "open-1"]],
	])("limit %i counts incomplete tasks only", (limit, expected) => {
		const response = runBridge(doc, "task.list", { filter: "inbox", limit });
		expect(response.ok).toBe(true);
		expect(names(response)).toEqual(expected);
	});

	test("newestFirst sorts by creation date before applying the limit", () => {
		const dated = [
			{ ...jxaTask("old"), creationDate: new Date("2026-01-01") },
			{ ...jxaTask("done-new", { completed: true }), creationDate: new Date("2026-07-01") },
			{ ...jxaTask("newest"), creationDate: new Date("2026-06-30") },
			{ ...jxaTask("middle"), creationDate: new Date("2026-03-15") },
		];
		const response = runBridge({ inboxTasks: makeElementArray(dated) }, "task.list", {
			filter: "inbox",
			limit: 2,
			newestFirst: true,
		});
		expect(response.ok).toBe(true);
		expect(names(response)).toEqual(["newest", "middle"]);
	});

	test("default limit returns all incomplete tasks even past 500 raw entries", () => {
		const bigEntries = [
			...Array.from({ length: 600 }, (_, i) => jxaTask(`done-${i}`, { completed: true })),
			jxaTask("open-late"),
		];
		const response = runBridge({ inboxTasks: makeElementArray(bigEntries) }, "task.list", {
			filter: "inbox",
		});
		expect(response.ok).toBe(true);
		expect(names(response)).toEqual(["open-late"]);
	});
});
