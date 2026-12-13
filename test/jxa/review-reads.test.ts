/**
 * review and collect reads: a few completed tasks are read inside OmniFocus
 * with one evaluateJavascript call, many with batch reads over all tasks.
 */

import { describe, expect, test } from "bun:test";
import {
	makeCountingList,
	makeElementArray,
	makeJxaObject,
	makeProject,
	runBridge,
} from "./bridge-harness.js";

function completedTasks(projects: Array<string | null>) {
	const tasks = projects.map((project, i) => ({
		id: `rr${i}`,
		name: `task ${i}`,
		note: "",
		completed: true,
		completionDate: new Date(),
		estimatedMinutes: 10,
		tags: [{ name: "t" }],
		containingProject: project === null ? null : { name: project },
	}));
	for (const t of tasks) makeJxaObject(t);
	return makeCountingList(tasks);
}

type Row = Record<string, unknown>;

/** Runs `op` over `count` completed tasks whose in-app note text differs from the JXA one. */
function readCompleted(op: string, count: number, failingBatch = false) {
	const completionDate = new Date(Date.now() - 1000 * 60);
	completionDate.setSeconds(0, 0);
	const tasks = Array.from({ length: count }, (_, i) => ({
		...{ id: `rc${i}`, name: `task ${i}`, completed: true, completionDate },
		...(i % 3 === 0
			? { note: "see link", inAppNote: "see link <https://example.com>" }
			: { note: i % 3 === 1 ? "" : "a\nb\n" }),
		estimatedMinutes: [null, 10, 0][i % 3],
		tags: i % 2 ? [{ name: "b" }, { name: "a" }] : [],
		containingProject: i % 2 ? { name: "Errands" } : null,
	}));
	for (const t of tasks) makeJxaObject(t);
	const list = makeCountingList(tasks);
	if (failingBatch) {
		const value = () => {
			throw new Error("batch read failed");
		};
		Object.defineProperty(list.specifier, "name", { value });
	}
	const scripts: string[] = [];
	const doc = { flattenedTasks: list.specifier, flattenedProjects: () => [] };
	const { data } = runBridge(doc, op, { days: 7 }, { scripts });
	const rows = (
		Array.isArray(data) ? data : (data as { completedTasks: Row[] }).completedTasks
	) as Row[];
	return { list, rows, scripts };
}

const noReads = (item: Record<string, number>) => expect(Object.keys(item)).toEqual([]);

describe("review and collect reads", () => {
	test("review reads tasks with one script and reads projects in batches", () => {
		const list = completedTasks(["Errands", null]);
		const projects = [
			makeProject({ id: "a1", name: "One" }, [{ completed: true }, { completed: false }]),
			makeProject({ id: "a2", name: "Two" }, [{ completed: false }]),
		];
		const scripts: string[] = [];
		const doc = { flattenedTasks: list.specifier, flattenedProjects: () => projects };
		const response = runBridge(doc, "review", { days: 7 }, { scripts });
		expect(response.ok).toBe(true);
		expect(scripts.filter((s) => s.includes("formatCompletedIds"))).toHaveLength(1);
		// Formatting a project in OmniFocus costs about 7 ms and review needs only its name.
		expect(scripts.filter((s) => s.includes("formatProjectIds"))).toHaveLength(0);
		noReads(list.item);
		const data = response.data as { projectProgress: unknown[] };
		expect(data.projectProgress).toEqual([
			{ name: "One", taskCount: 2, completedCount: 1, percentage: 50 },
			{ name: "Two", taskCount: 1, completedCount: 0, percentage: 0 },
		]);
	});

	test("collect reads tasks in batches", () => {
		const list = completedTasks(["Errands"]);
		const response = runBridge({ flattenedTasks: list.specifier }, "collect", { days: 7 });
		expect(response.ok).toBe(true);
		expect(response.data).toHaveLength(1);
		noReads(list.item);
	});

	for (const op of ["review", "collect"]) {
		test(`${op} reads a few tasks in-app and only dates and ids in batches`, () => {
			const { list, rows, scripts } = readCompleted(op, 2);
			expect(rows).toHaveLength(2);
			expect(scripts).toHaveLength(1);
			expect(list.batch).toEqual({ completionDate: 1, id: 1 });
			noReads(list.item);
		});

		test(`${op} reads many tasks in batches, with the same rows as in-app`, () => {
			const many = readCompleted(op, 200);
			expect(many.scripts).toHaveLength(0);
			expect(Object.values(many.list.batch)).toEqual(Array(8).fill(1));
			noReads(many.list.item);
			expect(many.rows).toHaveLength(200);
			expect(many.rows[0]?.note).toBe("see link");
			expect(many.rows.slice(0, 2)).toEqual(readCompleted(op, 2).rows);
		});

		test(`${op} switches to batch reads at 120 matches and returns the same rows`, () => {
			const inApp = readCompleted(op, 119);
			expect(inApp.scripts).toHaveLength(1);
			expect(inApp.rows).toHaveLength(119);
			for (const count of [120, 121]) {
				const batch = readCompleted(op, count);
				expect(batch.scripts).toHaveLength(0);
				expect(batch.rows).toHaveLength(count);
				expect(batch.rows.slice(0, 119)).toEqual(inApp.rows);
			}
			expect(readCompleted(op, 0).rows).toEqual([]);
			expect(readCompleted(op, 0).scripts).toHaveLength(0);
			expect(readCompleted(op, 1).scripts).toHaveLength(1);
		});

		test(`${op} reads many tasks in-app when a batch read fails`, () => {
			const failing = readCompleted(op, 200, true);
			expect(failing.scripts).toHaveLength(1);
			expect(failing.rows).toEqual(readCompleted(op, 200).rows);
		});

		test(`${op} reads only completion dates when no task is in the period`, () => {
			const old = { id: "old1", name: "old", note: "", completed: true, estimatedMinutes: null };
			const list = makeCountingList([{ ...old, completionDate: new Date(0) }]);
			const doc = { flattenedTasks: list.specifier, flattenedProjects: () => [] };
			expect(runBridge(doc, op, { days: 7 }).ok).toBe(true);
			expect(list.batch).toEqual({ completionDate: 1 });
		});

		test(`${op} skips an open task with a completion date in the period`, () => {
			const open = { id: "open1", name: "open", note: "", completed: false };
			const tasks = [{ ...open, estimatedMinutes: null, completionDate: new Date() }];
			const doc = { flattenedTasks: makeElementArray(tasks), flattenedProjects: () => [] };
			const data = runBridge(doc, op, { days: 7 }).data as
				| unknown[]
				| { completedTasks: unknown[] };
			expect(Array.isArray(data) ? data : data.completedTasks).toEqual([]);
		});
	}
});

describe("review and collect encoding", () => {
	for (const op of ["review", "collect"]) {
		test(`${op}: no project is No Project, a project named Inbox stays Inbox`, () => {
			const list = completedTasks([null, "Inbox"]);
			const doc = { flattenedTasks: list.specifier, flattenedProjects: () => [] };
			const response = runBridge(doc, op, { days: 7 });
			const data = response.data as
				| Array<{ project: string }>
				| { completedTasks: Array<{ project: string }> };
			const rows = Array.isArray(data) ? data : data.completedTasks;
			expect(rows.map((r) => r.project)).toEqual(["No Project", "Inbox"]);
		});
	}
});

describe("review state", () => {
	test("a project with an unreadable status counts as active", () => {
		const projects = [makeProject({ id: "u1", name: "NoStatus", status: null }, [{}])];
		const doc = {
			flattenedTasks: makeElementArray([]),
			flattenedProjects: () => projects,
		};
		const response = runBridge(doc, "review", { days: 7 });
		const data = response.data as { projectProgress: Array<{ name: string }> };
		expect(data.projectProgress.map((p) => p.name)).toEqual(["NoStatus"]);
	});
});

describe("review with a failing nested batch read", () => {
	test("projectProgress is read project by project", () => {
		const projects = [
			makeProject({ id: "n1", name: "One" }, [{ completed: true }, { completed: false }]),
			makeProject({ id: "n2", name: "Two" }, [{ completed: false }]),
		];
		const doc = { flattenedTasks: makeElementArray([]), flattenedProjects: () => projects };
		const response = runBridge(doc, "review", { days: 7 }, { nestedReadThrows: true });
		expect((response.data as { projectProgress: unknown[] }).projectProgress).toEqual([
			{ name: "One", taskCount: 2, completedCount: 1, percentage: 50 },
			{ name: "Two", taskCount: 1, completedCount: 0, percentage: 0 },
		]);
	});
});
