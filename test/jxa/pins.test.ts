/** Pins the bridge's project, review, collect and change-list output, key order included. */

import { afterAll, beforeAll, describe, expect, setSystemTime, test } from "bun:test";
import {
	makeElementArray,
	makeJxaObject,
	makeMutableJxaObject,
	makeProject,
	runBridge,
} from "./bridge-harness.js";

beforeAll(() => setSystemTime(new Date("2026-03-10T12:00:00Z")));
afterAll(() => setSystemTime());

const day = (d: string) => new Date(`${d}T12:00:00Z`);
const json = (doc: Record<string, unknown>, op: string, params: Record<string, unknown> = {}) =>
	JSON.stringify(runBridge(doc, op, params).data);

function projectDoc() {
	const alpha = makeProject(
		{
			...{ id: "p1", name: "Alpha", note: "N", status: "on hold status" },
			...{ flagged: true, sequential: true, tags: [{ name: "Home" }] },
			...{ dueDate: day("2026-03-01"), deferDate: day("2026-02-01") },
			...{ effectiveDueDate: day("2026-03-02"), effectiveDeferDate: day("2026-02-02") },
			...{ creationDate: day("2026-01-01"), modificationDate: day("2026-01-02") },
		},
		[{ completed: true }, { completed: false, dueDate: day("2026-03-01") }],
		{ parentFolder: { name: "Work" } },
	);
	const projects = [alpha, makeProject({ id: "p2", name: "Beta" })];
	return { flattenedProjects: () => projects };
}

describe("project pins", () => {
	test("project.list full: exact JSON", () => {
		expect(json(projectDoc(), "project.list", { full: true })).toMatchSnapshot();
	});

	test("project.list count: exact JSON", () => {
		expect(json(projectDoc(), "project.list", { count: true })).toMatchSnapshot();
	});

	test("project.list plain: names", () => {
		expect(json(projectDoc(), "project.list")).toBe('["Alpha","Beta"]');
	});

	test("project.list limit applies after activeOnly", () => {
		const projects = [true, false, false].map((completed, i) =>
			makeProject({ id: `l${i}`, name: `L${i}` }, [{ completed }]),
		);
		const params = { activeOnly: true, limit: 1, count: true };
		expect(json({ flattenedProjects: () => projects }, "project.list", params)).toBe(
			'[{"id":"l1","name":"L1","status":"active","taskCount":1}]',
		);
	});

	test("project.create: exact JSON", () => {
		const doc = { flattenedProjects: () => [], projects: { push: () => undefined } };
		const params = { name: "New", note: "X", status: "onhold", sequential: true, flag: true };
		expect(json(doc, "project.create", params)).toMatchSnapshot();
	});

	test("project.get, project.update and project.rename: exact JSON", () => {
		expect(json(projectDoc(), "project.get", { id: "p1" })).toMatchSnapshot("get");
		const edits = { name: "New", note: "X", noteAppend: "Y", status: "onhold", flag: true };
		expect(json(projectDoc(), "project.update", { id: "p1", ...edits })).toMatchSnapshot("update");
		const rename = { id: "p1", newName: "New" };
		expect(json(projectDoc(), "project.rename", rename)).toMatchSnapshot("rename");
	});
});

/** A document with three recently completed tasks and one completed 30 days ago. */
function completedDoc() {
	const entry = (id: string, date: string, over: Record<string, unknown> = {}) => ({
		...{ id, name: id, completed: true, completionDate: day(date), note: null },
		...{ estimatedMinutes: null, tags: [], containingProject: null },
		...over,
	});
	const tasks = [
		entry("r1", "2026-03-09", {
			note: "n",
			estimatedMinutes: 15,
			tags: [makeJxaObject({ name: "a" }), makeJxaObject({ name: "b" })],
			containingProject: makeJxaObject({ name: "Errands" }),
		}),
		entry("r2", "2026-03-08", { estimatedMinutes: 0 }),
		entry("r3", "2026-03-08", { containingProject: makeJxaObject({ name: "Inbox" }) }),
		entry("r4", "2026-02-08"),
	];
	const projects = [
		makeProject({ id: "e", name: "Errands" }, [{ completed: true }, { completed: false }]),
		makeProject({ id: "h", name: "Held", status: "on hold status" }, [{ completed: true }]),
		makeProject({ id: "v", name: "Void" }),
	];
	const flattenedTasks = Object.assign(makeElementArray(tasks), {
		whose: () => () => tasks.slice(0, 3).map(makeJxaObject),
	});
	return { flattenedTasks, flattenedProjects: () => projects };
}

describe("review and collect pins", () => {
	test("review: exact JSON", () => {
		const { meta, ...data } = runBridge(completedDoc(), "review").data as Record<string, unknown>;
		expect(JSON.stringify(data)).toMatchSnapshot();
	});

	test("collect: exact JSON", () => {
		expect(json(completedDoc(), "collect")).toMatchSnapshot();
	});
});

/** One task and one project "Errands" for the change-list pins. */
function editDoc() {
	const task = makeMutableJxaObject({ id: "e1", name: "Old", note: "", tags: [] });
	const projects = [makeProject({ id: "e", name: "Errands" })];
	return {
		flattenedTasks: Object.assign(() => [task], { byId: () => task }),
		inboxTasks: () => [task],
		flattenedProjects: () => projects,
	};
}

const edits = { name: "New", note: "", noteAppend: "more", flag: true };
const changesOf = (data: unknown) => JSON.stringify((data as { changes: string[] }).changes);

describe("change list pins", () => {
	test("task.update changes", () => {
		const run = (project: string) =>
			changesOf(
				runBridge(editDoc(), "task.update", { id: "e1", incomplete: true, ...edits, project }).data,
			);
		expect(run("Errands")).toBe(
			'["marked incomplete","renamed → New","note set","note appended","flagged","moved to project: Errands"]',
		);
		expect(run("Nope")).toEndWith('"project lookup failed: Project not found: \\"Nope\\""]');
	});

	test("bulk.update changes", () => {
		const run = (project: string) => {
			const updates = [{ id: "e1", incomplete: true, ...edits, project }];
			return changesOf((runBridge(editDoc(), "bulk.update", { updates }).data as unknown[])[0]);
		};
		expect(run("errand")).toBe(
			'["uncompleted","renamed → New","note appended","flagged","moved to errand"]',
		);
		expect(run("Nope")).toEndWith('"project move failed: Project not found: \\"Nope\\""]');
	});

	test("inbox.process changes", () => {
		const params = { id: "e1", complete: true, incomplete: true, ...edits, project: "Errands" };
		expect(changesOf(runBridge(editDoc(), "inbox.process", params).data)).toBe(
			'["completed","renamed → New","note set","note appended","moved to project: Errands","flagged"]',
		);
	});
});
