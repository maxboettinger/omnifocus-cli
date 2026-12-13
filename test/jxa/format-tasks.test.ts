/**
 * The bridge formats task objects inside OmniFocus: one evaluateJavascript
 * call for N tasks instead of about 35 Apple Events per task. These tests
 * pin the JSON every op returned before that change.
 */

import { describe, expect, test } from "bun:test";
import { makeElementArray, makeJxaObject, runBridge } from "./bridge-harness.js";

const TASK_KEYS = [
	"name",
	"id",
	"note",
	"dueDate",
	"deferDate",
	"plannedDate",
	"effectiveDueDate",
	"effectiveDeferDate",
	"effectivePlannedDate",
	"flagged",
	"effectiveFlagged",
	"estimatedMinutes",
	"completed",
	"dropped",
	"effectivelyCompleted",
	"effectivelyDropped",
	"completionDate",
	"creationDate",
	"modificationDate",
	"sequential",
	"inInbox",
	"blocked",
	"project",
	"parentTask",
	"tags",
	"repetitionRule",
	"childCount",
];

const FORECAST_KEYS = [
	"name",
	"id",
	"note",
	"dueDate",
	"deferDate",
	"plannedDate",
	"effectiveDueDate",
	"effectiveDeferDate",
	"effectivePlannedDate",
	"flagged",
	"effectiveFlagged",
	"project",
	"parentTask",
	"tags",
	"estimatedMinutes",
	"sequential",
	"blocked",
	"repetitionRule",
	"childCount",
	"creationDate",
	"modificationDate",
	"completed",
	"dropped",
	"effectivelyCompleted",
	"effectivelyDropped",
	"completionDate",
	"inInbox",
	"daysOverdue",
];

function entry(id: string, overrides: Record<string, unknown> = {}): Record<string, unknown> {
	return {
		name: `Task ${id}`,
		id,
		note: "",
		dueDate: null,
		deferDate: null,
		plannedDate: null,
		flagged: false,
		estimatedMinutes: null,
		completed: false,
		completionDate: null,
		blocked: false,
		...overrides,
	};
}

/** flattenedTasks whose materialized refs count every per-task read. */
function countingTasks(entries: Array<Record<string, unknown>>, reads: Record<string, number>) {
	return new Proxy(makeElementArray(entries), {
		apply: () =>
			entries.map((e) => {
				const obj: Record<string, () => unknown> = {};
				for (const key of Object.keys(e)) {
					obj[key] = () => {
						reads[key] = (reads[key] ?? 0) + 1;
						return e[key];
					};
				}
				return obj;
			}),
	});
}

/** flattenedTasks with byId, so task.get resolves each fixture by its id. */
function tasksById(entries: Array<Record<string, unknown>>): CallableFunction {
	const specifier = makeElementArray(entries);
	Object.defineProperty(specifier, "byId", {
		value: (id: string) => {
			const e = entries.find((x) => x.id === id);
			if (!e) throw new Error("not found");
			return makeJxaObject(e);
		},
	});
	return specifier;
}

const iso = (s: string) => new Date(s);

describe("in-app task formatter", () => {
	test("task.list formats all returned tasks with one evaluateJavascript call", () => {
		const reads: Record<string, number> = {};
		const entries = ["a", "b", "c", "d", "e"].map((id) => entry(id));
		const scripts: string[] = [];
		const response = runBridge(
			{ flattenedTasks: countingTasks(entries, reads) },
			"task.list",
			{ filter: "all", limit: 5 },
			{ scripts },
		);
		expect(response.ok).toBe(true);
		expect((response.data as Array<{ id: string }>).map((t) => t.id)).toEqual([
			"a",
			"b",
			"c",
			"d",
			"e",
		]);
		expect(scripts.filter((s) => s.includes("formatTaskIds"))).toHaveLength(1);
		expect(reads.name ?? 0).toBe(0);
		expect(reads.note ?? 0).toBe(0);
		expect(reads.dueDate ?? 0).toBe(0);
	});

	test("a formatted task has the same 27 keys in the same order as before", () => {
		const response = runBridge(
			{ flattenedTasks: makeElementArray([entry("k1", { blocked: true })]) },
			"task.list",
			{ filter: "all" },
		);
		expect(response.ok).toBe(true);
		const [task] = response.data as Array<Record<string, unknown>>;
		expect(Object.keys(task as object)).toEqual(TASK_KEYS);
		// blocked has no in-app equivalent; it comes from the JXA batch read.
		expect(task).toMatchObject({ blocked: true });
	});

	test("values per task kind", () => {
		const parentRef = makeJxaObject({ id: "t-inbox", name: "Plan trip" });
		const child = entry("t-sub", {
			name: "Book train",
			inInbox: true,
			blocked: true,
			parentTask: parentRef,
		});
		const fixtures = [
			entry("t-active", {
				name: "Buy milk",
				dueDate: iso("2026-12-20T09:00:00.000Z"),
				effectiveDueDate: iso("2026-12-20T09:00:00.000Z"),
				flagged: true,
				effectiveFlagged: true,
				estimatedMinutes: 15,
				// In-app dates carry milliseconds; Apple Event dates never did.
				creationDate: iso("2026-12-01T08:00:00.250Z"),
				modificationDate: iso("2026-12-02T08:00:00.999Z"),
				containingProject: makeJxaObject({ name: "Errands" }),
				tags: [makeJxaObject({ name: "Home" }), makeJxaObject({ name: "Errand" })],
			}),
			entry("t-done", {
				name: "Pay rent",
				note: "paid by transfer",
				completed: true,
				effectivelyCompleted: true,
				completionDate: iso("2026-12-03T10:00:00.000Z"),
				containingProject: makeJxaObject({ name: "Errands" }),
			}),
			entry("t-dropped", { name: "Old idea", dropped: true, effectivelyDropped: true }),
			entry("t-in-dropped", {
				name: "Draft outline",
				effectivelyDropped: true,
				containingProject: makeJxaObject({ name: "Old plans" }),
			}),
			entry("t-repeat", {
				name: "Water plants",
				deferDate: iso("2026-12-14T07:00:00.000Z"),
				effectiveDeferDate: iso("2026-12-14T07:00:00.000Z"),
				repetitionRule: makeJxaObject({
					recurrenceString: "FREQ=WEEKLY",
					method: "fixed repetition",
				}),
				containingProject: makeJxaObject({ name: "Home" }),
			}),
			entry("t-inbox", {
				name: "Plan trip",
				note: null,
				inInbox: true,
				sequential: true,
				plannedDate: iso("2026-12-15T12:00:00.000Z"),
				effectivePlannedDate: iso("2026-12-15T12:00:00.000Z"),
				tasks: [child],
			}),
			child,
		];
		const doc = { flattenedTasks: tasksById(fixtures) };
		const get = (id: string) => {
			const r = runBridge(doc, "task.get", { query: id });
			expect(r.ok).toBe(true);
			return r.data;
		};
		const base = {
			note: "",
			dueDate: null,
			deferDate: null,
			plannedDate: null,
			effectiveDueDate: null,
			effectiveDeferDate: null,
			effectivePlannedDate: null,
			flagged: false,
			effectiveFlagged: false,
			estimatedMinutes: null,
			completed: false,
			dropped: false,
			effectivelyCompleted: false,
			effectivelyDropped: false,
			completionDate: null,
			creationDate: null,
			modificationDate: null,
			sequential: false,
			inInbox: false,
			blocked: false,
			project: "Inbox",
			parentTask: null,
			tags: [],
			repetitionRule: null,
			childCount: 0,
		};
		expect(get("t-active")).toEqual({
			...base,
			name: "Buy milk",
			id: "t-active",
			dueDate: "2026-12-20T09:00:00.000Z",
			effectiveDueDate: "2026-12-20T09:00:00.000Z",
			flagged: true,
			effectiveFlagged: true,
			estimatedMinutes: 15,
			creationDate: "2026-12-01T08:00:00.000Z",
			modificationDate: "2026-12-02T08:00:00.000Z",
			project: "Errands",
			tags: ["Home", "Errand"],
		});
		expect(get("t-done")).toEqual({
			...base,
			name: "Pay rent",
			id: "t-done",
			note: "paid by transfer",
			completed: true,
			effectivelyCompleted: true,
			completionDate: "2026-12-03T10:00:00.000Z",
			project: "Errands",
		});
		expect(get("t-dropped")).toEqual({
			...base,
			name: "Old idea",
			id: "t-dropped",
			dropped: true,
			effectivelyDropped: true,
		});
		expect(get("t-in-dropped")).toEqual({
			...base,
			name: "Draft outline",
			id: "t-in-dropped",
			effectivelyDropped: true,
			project: "Old plans",
		});
		expect(get("t-repeat")).toEqual({
			...base,
			name: "Water plants",
			id: "t-repeat",
			deferDate: "2026-12-14T07:00:00.000Z",
			effectiveDeferDate: "2026-12-14T07:00:00.000Z",
			project: "Home",
			// JXA returned the rule as a record without the methods the old
			// formatter called, so repetitionRule was always null; it stays so.
			repetitionRule: null,
		});
		expect(get("t-inbox")).toEqual({
			...base,
			name: "Plan trip",
			id: "t-inbox",
			plannedDate: "2026-12-15T12:00:00.000Z",
			effectivePlannedDate: "2026-12-15T12:00:00.000Z",
			sequential: true,
			inInbox: true,
			childCount: 1,
		});
		expect(get("t-sub")).toEqual({
			...base,
			name: "Book train",
			id: "t-sub",
			inInbox: true,
			blocked: true,
			parentTask: { id: "t-inbox", name: "Plan trip" },
		});
	});

	test("forecast and inbox list keep their reduced shapes", () => {
		const yesterday = new Date(Date.now() - 86400000);
		const forecast = runBridge(
			{ flattenedTasks: makeElementArray([entry("f1", { dueDate: yesterday })]) },
			"forecast",
			{},
		);
		expect(forecast.ok).toBe(true);
		const [item] = (forecast.data as { overdue: Array<Record<string, unknown>> }).overdue;
		expect(Object.keys(item as object)).toEqual(FORECAST_KEYS);
		expect(item).toMatchObject({ daysOverdue: 1, completed: false, inInbox: false });

		const due = iso("2026-12-20T09:00:00.000Z");
		const inbox = runBridge(
			{
				inboxTasks: makeElementArray([
					entry("i1", {
						dueDate: due,
						effectiveDueDate: iso("2026-12-18T09:00:00.000Z"),
						blocked: true,
						inInbox: true,
						tags: [makeJxaObject({ name: "Home" })],
						creationDate: null,
					}),
				]),
			},
			"inbox.list",
			{},
		);
		expect(inbox.ok).toBe(true);
		const [row] = inbox.data as Array<Record<string, unknown>>;
		expect(Object.keys(row as object)).toEqual(TASK_KEYS);
		// The inbox row reports the task's own dates as its effective ones and
		// never marks a task blocked, as before.
		expect(row).toMatchObject({
			dueDate: "2026-12-20T09:00:00.000Z",
			effectiveDueDate: "2026-12-20T09:00:00.000Z",
			blocked: false,
			inInbox: true,
			project: "Inbox",
			tags: ["Home"],
		});
	});
});
