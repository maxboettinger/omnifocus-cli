/**
 * project.list reads: projects are formatted inside OmniFocus with one
 * evaluateJavascript call, and only `name`, `id`, `status` and `note` are
 * read through JXA, one batch each.
 */

import { describe, expect, test } from "bun:test";
import { makeCountingList, makeJxaObject, makeProject, runBridge } from "./bridge-harness.js";

const rows = [
	{ id: "r1", name: "Alpha", status: "active status", note: "first" },
	{ id: "r2", name: "Beta", status: "on hold status", note: "" },
	{ id: "r3", name: "Gamma", status: "active status", note: null },
];

function countingDoc() {
	for (const r of rows) makeProject(r, [{ completed: false }]);
	const list = makeCountingList(rows);
	return { list, doc: { flattenedProjects: list.specifier } };
}

function formatScripts(scripts: string[]): string[] {
	return scripts.filter((s) => s.includes("formatProjectIds"));
}

describe("project.list reads", () => {
	test("project.list full formats all projects with one evaluateJavascript call", () => {
		const { list, doc } = countingDoc();
		const scripts: string[] = [];
		const response = runBridge(doc, "project.list", { full: true }, { scripts });
		expect(response.ok).toBe(true);
		expect(formatScripts(scripts)).toHaveLength(1);
		for (const value of Object.values(list.item)) expect(value).toBe(0);
		for (const key of ["name", "id", "status", "note"]) expect(list.batch[key]).toBe(1);
	});

	test("project.list count reads no notes", () => {
		const { list, doc } = countingDoc();
		expect(runBridge(doc, "project.list", { count: true }).ok).toBe(true);
		expect(list.batch.note).toBeUndefined();
	});

	test("project.list limit formats only the projects it returns", () => {
		const { doc } = countingDoc();
		const scripts: string[] = [];
		runBridge(doc, "project.list", { full: true, limit: 1 }, { scripts });
		const [script] = formatScripts(scripts);
		const payload = JSON.parse(/var payload = (.*);\n/.exec(script as string)?.[1] as string);
		expect(payload.formatProjectIds).toEqual(["r1"]);
	});
});

describe("project.list encoding", () => {
	test("dates are whole-second ISO strings or null, note empty, parentFolder null", () => {
		const due = new Date("2026-01-02T03:04:05.678Z");
		const project = makeProject(
			{ id: "e1", name: "Dated", note: null, dueDate: due, creationDate: due },
			[],
			{ parentFolder: { name: "Folder" } },
		);
		const response = runBridge({ flattenedProjects: () => [project] }, "project.list", {
			full: true,
		});
		const [row] = response.data as Array<Record<string, unknown>>;
		expect(row?.dueDate).toBe("2026-01-02T03:04:05.000Z");
		expect(row?.creationDate).toBe("2026-01-02T03:04:05.000Z");
		expect(row?.deferDate).toBeNull();
		expect(row?.modificationDate).toBeNull();
		expect(row?.note).toBe("");
		expect(row?.parentFolder).toBeNull();
	});

	test("an unreadable status reads as active", () => {
		const project = makeProject({ id: "s1", name: "NoStatus", status: null });
		const response = runBridge({ flattenedProjects: () => [project] }, "project.list", {
			count: true,
		});
		expect(response.data).toEqual([{ id: "s1", name: "NoStatus", status: "active", taskCount: 0 }]);
	});

	test("a failed script reports Could not read projects", () => {
		const broken = Object.defineProperty({}, "name", {
			enumerable: true,
			get: () => {
				throw new Error("boom");
			},
		});
		const project = makeProject({ id: "f1", name: "Broken" }, [], broken);
		const response = runBridge({ flattenedProjects: () => [project] }, "project.list", {
			full: true,
		});
		expect(response.ok).toBe(false);
		expect(response.error).toContain("Could not read projects: ");
	});
});

describe("project.list state", () => {
	const specs = [
		{ id: "m1", name: "Alpha", status: "active status", tasks: [{ completed: true }] },
		{ id: "m2", name: "Alpine", status: "on hold status", tasks: [{ completed: false }] },
		{ id: "m3", name: "Beta", status: "active status", tasks: [{ completed: false }] },
		{ id: "m4", name: "Gamal", status: "active status", tasks: [] },
		{ id: "m5", name: "Balance", status: "dropped status", tasks: [{ completed: false }] },
	];
	const open = (s: (typeof specs)[number]) => s.tasks.some((t) => !t.completed);

	function expected(p: { search?: string; status?: string; activeOnly?: boolean; limit?: number }) {
		const wanted = p.status === "active" ? "active status" : "on hold status";
		const out = specs.filter(
			(s) =>
				(!p.search || s.name.toLowerCase().includes(p.search)) &&
				(!p.status || s.status === wanted) &&
				(!p.activeOnly || open(s)),
		);
		return (p.limit ? out.slice(0, p.limit) : out).map((s) => s.name);
	}

	test("the same projects in the same order for every mix of filters", () => {
		const projects = specs.map((s) => makeProject(s, s.tasks));
		const doc = { flattenedProjects: () => projects };
		for (const search of [undefined, "al"])
			for (const status of [undefined, "active", "onhold"])
				for (const activeOnly of [false, true])
					for (const limit of [undefined, 1, 2])
						for (const mode of [{}, { full: true }, { count: true }, { full: true, count: true }]) {
							const p = { search, status, activeOnly, limit };
							const response = runBridge(doc, "project.list", { ...p, ...mode });
							const data = response.data as Array<string | { name: string }>;
							const names = data.map((d) => (typeof d === "string" ? d : d.name));
							expect({ p, mode, names }).toEqual({ p, mode, names: expected(p) });
						}
	});

	test("a negative limit returns the first match in every mode", () => {
		const projects = specs.map((s) => makeProject(s, s.tasks));
		const doc = { flattenedProjects: () => projects };
		for (const activeOnly of [false, true])
			for (const mode of [{}, { full: true }, { count: true }]) {
				const response = runBridge(doc, "project.list", { ...mode, activeOnly, limit: -1 });
				const data = response.data as Array<string | { name: string }>;
				const names = data.map((d) => (typeof d === "string" ? d : d.name));
				expect({ mode, names }).toEqual({ mode, names: expected({ activeOnly, limit: 1 }) });
			}
	});

	test("full wins over count", () => {
		const projects = specs.map((s) => makeProject(s, s.tasks));
		const response = runBridge({ flattenedProjects: () => projects }, "project.list", {
			full: true,
			count: true,
			limit: 1,
		});
		const [row] = response.data as Array<Record<string, unknown>>;
		expect(row?.completedTaskCount).toBe(1);
	});
});

describe("project.list with a failing nested batch read", () => {
	const projects = () => [
		makeProject({ id: "n1", name: "Open" }, [{ completed: true }, { completed: false }]),
		makeProject({ id: "n2", name: "Done" }, [{ completed: true }]),
	];

	for (const mode of [{ full: true }, { count: true }, { activeOnly: true }]) {
		test(`${Object.keys(mode)[0]} reads project by project`, () => {
			const list = projects();
			const doc = { flattenedProjects: () => list };
			const batch = runBridge(doc, "project.list", mode);
			const fallback = runBridge(doc, "project.list", mode, { nestedReadThrows: true });
			expect(fallback).toEqual(batch);
		});
	}

	test("a project whose own read fails has zero tasks", () => {
		const list = projects();
		Object.assign(list[1] as object, { flattenedTasks: { completed: fail } });
		const doc = { flattenedProjects: () => list };
		const response = runBridge(doc, "project.list", { count: true }, { nestedReadThrows: true });
		const data = response.data as Array<{ taskCount: number }>;
		expect(data.map((p) => p.taskCount)).toEqual([2, 0]);
	});
});

describe("a project whose in-app id differs from its JXA id", () => {
	const shape = [
		...["id", "name", "note", "status", "dueDate", "deferDate", "effectiveDueDate"],
		...["effectiveDeferDate", "flagged", "sequential", "completed", "completionDate"],
		...["creationDate", "modificationDate", "parentFolder", "tags", "taskCount"],
		"completedTaskCount",
	];
	const fresh = () =>
		makeProject({ id: "root-task", name: "Fresh" }, [{ completed: true }, { completed: false }], {
			id: { primaryKey: "in-app-project" },
		});
	const doc = () => {
		const list = [fresh()];
		return { flattenedProjects: () => list };
	};

	test("project.get returns the frozen shape with the JXA id", () => {
		const response = runBridge(doc(), "project.get", { id: "root-task" });
		expect(response.error).toBeUndefined();
		const data = response.data as Record<string, unknown>;
		expect(Object.keys(data)).toEqual([...shape, "overdueCount", "completionPercentage"]);
		expect(data).toMatchObject({
			...{ id: "root-task", name: "Fresh", status: "active", parentFolder: null },
			...{ taskCount: 2, completedTaskCount: 1, overdueCount: 0, completionPercentage: 50 },
		});
	});

	test("project.create returns the frozen shape with the JXA id", () => {
		const list = Object.assign(() => [], { push: () => 1 });
		const response = runBridge({ flattenedProjects: () => [], projects: list }, "project.create", {
			name: "Fresh",
		});
		const data = response.data as { id: string; project: Record<string, unknown> | null };
		expect(Object.keys(data.project ?? {})).toEqual(shape);
		expect(data.project).toMatchObject({ id: data.id, name: "Fresh", parentFolder: null });
	});

	test("project.update and project.rename return the project", () => {
		const params = { id: "root-task", flag: true, newName: "Renamed" };
		const update = runBridge(doc(), "project.update", params).data;
		expect(update).toMatchObject({ project: { id: "root-task", flagged: true } });
		const rename = runBridge(doc(), "project.rename", params).data;
		expect(rename).toMatchObject({ project: { id: "root-task", name: "Renamed" } });
	});

	test("project.list full returns the project", () => {
		const response = runBridge(doc(), "project.list", { full: true });
		expect(response.data).toMatchObject([{ id: "root-task", name: "Fresh", taskCount: 2 }]);
	});

	test("a project OmniFocus cannot resolve is an error, never null", () => {
		const unknown = makeJxaObject({ id: "gone", name: "Gone", note: "", status: "active status" });
		const unknownDoc = { flattenedProjects: () => [unknown] };
		for (const [op, params] of [
			["project.get", { id: "gone" }],
			["project.list", { full: true }],
		] as const) {
			const response = runBridge(unknownDoc, op, params);
			expect(response.ok).toBe(false);
			expect(response.error).toContain("Could not read projects: no project with ID gone");
		}
	});
});

function fail(): never {
	throw new Error("boom");
}
