/**
 * Test harness for src/jxa/bridge.js.
 *
 * The bridge is plain pre-ES6 JavaScript whose only environmental dependency
 * is the JXA `Application` global. Evaluating the script with a stubbed
 * `Application` lets us exercise the real op handlers without OmniFocus.
 *
 * JXA object references are callable specifiers: `doc.inboxTasks` is an
 * object with batch property getters (`.name()` returns an array of names)
 * that can also be invoked (`doc.inboxTasks()` returns the element array).
 * `makeElementArray` reproduces that shape.
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";

const bridgeSource = readFileSync(join(import.meta.dir, "../../src/jxa/bridge.js"), "utf8")
	// strip the osascript shebang — invalid syntax inside new Function
	.replace(/^#![^\n]*\n/, "");

export interface BridgeResponse {
	ok: boolean;
	data?: unknown;
	error?: string;
	candidates?: unknown[];
}

type JxaValue = unknown;

/**
 * Every fixture task the harness builds is registered here by id, as its raw
 * property record, so the fake Omni Automation `Task.byIdentifier(id)` can
 * answer for the same task the JXA stubs describe. Raw records (not the JXA
 * getters) are read, so per-task JXA reads stay countable in tests.
 */
const registry = new Map<string, Record<string, JxaValue>>();
const ELEMENTS = Symbol("elements");
/** Projects have their own registry: their ids may repeat task ids. */
const projectRegistry = new Map<string, () => Record<string, unknown>>();
/** The same projects by root task id, which is the id JXA reports. */
const rootTaskRegistry = new Map<string, () => Record<string, unknown>>();
/** Batch getters an empty element array still answers, with `[]`. */
const EMPTY_KEYS = ["id", "name", "status", "note", "completed", "completionDate"];

function register(props: Record<string, JxaValue>): void {
	if (typeof props.id === "string") registry.set(props.id, props);
}

/** A JXA element array: callable (returns elements) with batch property getters. */
export function makeElementArray(elements: Array<Record<string, JxaValue>>): CallableFunction {
	const specifier = (() => elements.map(makeJxaObject)) as CallableFunction;
	for (const e of elements) register(e);
	Object.defineProperty(specifier, ELEMENTS, { value: elements });
	const keys = new Set(elements.length ? elements.flatMap((e) => Object.keys(e)) : EMPTY_KEYS);
	for (const key of keys) {
		// defineProperty: plain assignment fails for readonly Function props like `name`
		Object.defineProperty(specifier, key, {
			value: () => elements.map((e) => e[key] ?? null),
		});
	}
	return specifier;
}

/**
 * An element array that counts reads: `batch[key]` counts batch getter calls
 * (`specifier.name()`), `item[key]` counts per-element getter calls
 * (`specifier()[i].name()`).
 */
export function makeCountingList(elements: Array<Record<string, JxaValue>>): {
	specifier: CallableFunction;
	batch: Record<string, number>;
	item: Record<string, number>;
} {
	const batch: Record<string, number> = {};
	const item: Record<string, number> = {};
	const objects = elements.map((e) => {
		const obj: Record<string, () => JxaValue> = {};
		for (const [key, value] of Object.entries(e)) {
			obj[key] = () => {
				item[key] = (item[key] ?? 0) + 1;
				return value;
			};
		}
		return obj;
	});
	const specifier = (() => objects) as CallableFunction;
	for (const key of new Set(elements.flatMap((e) => Object.keys(e)))) {
		const count = <T>(k: string, values: T) => {
			batch[k] = (batch[k] ?? 0) + 1;
			return values;
		};
		const getter = () =>
			count(
				key,
				elements.map((e) => e[key] ?? null),
			);
		// `tasks.tags.name()` gives one array per task, `tasks.containingProject.name()` a name or null.
		const nameOf = (v: JxaValue) =>
			Array.isArray(v) ? v.map((t) => raw(t, "name")) : raw(v, "name");
		Object.defineProperty(getter, "name", {
			value: () =>
				count(
					`${key}.name`,
					elements.map((e) => nameOf(e[key]) ?? null),
				),
		});
		Object.defineProperty(specifier, key, { value: getter });
	}
	return { specifier, batch, item };
}

/**
 * Gives a plain element-array function (`() => [objects]`) the batch property
 * getters a JXA specifier has (`specifier.name()`), derived from the elements'
 * own getters. A function that already has a batch getter for a key keeps it.
 */
function withBatchGetters(fn: CallableFunction, nestedReadThrows?: boolean): CallableFunction {
	const builtin = new Set(["length", "prototype", "arguments", "caller"]);
	const own = fn as unknown as Record<string, unknown>;
	const hasBatch = (k: string) =>
		!builtin.has(k) && (k !== "name" || typeof own.name === "function");
	if (Object.getOwnPropertyNames(fn).some(hasBatch)) return fn;
	const elements = fn() as Array<Record<string, unknown>> | undefined;
	if (!Array.isArray(elements)) return fn;
	const wrapper = ((...args: unknown[]) => fn(...args)) as CallableFunction;
	const keys = elements.length ? elements.flatMap((e) => (e ? Object.keys(e) : [])) : EMPTY_KEYS;
	for (const key of new Set(keys)) {
		const getter = () => elements.map((e) => raw(e, key) ?? null);
		// A nested batch read (`projects.flattenedTasks.completed()`) gives one array per element.
		const nested = (k: string) => () => {
			if (nestedReadThrows) throw new Error("nested batch read failed");
			return elements.map((e) => {
				const inner = e?.[key] as Record<string, unknown> | undefined;
				return typeof inner?.[k] === "function" ? (inner[k] as () => unknown)() : [];
			});
		};
		Object.defineProperty(getter, "completed", { value: nested("completed") });
		Object.defineProperty(wrapper, key, { value: getter });
	}
	return wrapper;
}

/** A single JXA object: every property becomes a zero-arg getter method. */
export function makeJxaObject(props: Record<string, JxaValue>): Record<string, () => JxaValue> {
	register(props);
	const obj: Record<string, () => JxaValue> = {};
	for (const [key, value] of Object.entries(props)) {
		obj[key] = () => value;
	}
	return obj;
}

/**
 * A mutable JXA object: reads are zero-arg getter calls (`task.dueDate()`),
 * writes are plain assignments (`task.dueDate = d`) that later reads observe —
 * exactly how JXA object specifiers behave. Keys listed in `readonlyKeys`
 * silently ignore writes, simulating OmniFocus refusing a change.
 */
export function makeMutableJxaObject(
	props: Record<string, JxaValue>,
	opts: { readonlyKeys?: string[] } = {},
): Record<string, unknown> {
	const state: Record<string, JxaValue> = { ...props };
	const readonly = new Set(opts.readonlyKeys ?? []);
	register(state);
	return new Proxy(
		{},
		{
			get: (_target, key) => {
				if (typeof key !== "string") return undefined;
				return () => state[key] ?? null;
			},
			set: (_target, key, value) => {
				if (typeof key === "string" && !readonly.has(key)) state[key] = value;
				return true;
			},
		},
	);
}

/** A specifier whose materialized `refs` may disagree with its `batch` getters. */
export function makeDisagreeingList(
	refs: Array<Record<string, unknown>>,
	batch: Record<string, unknown[]>,
): CallableFunction {
	const specifier = (() => refs) as CallableFunction;
	for (const [key, values] of Object.entries(batch)) {
		Object.defineProperty(specifier, key, { value: () => values });
	}
	return specifier;
}

/** A JXA task record with every commonly read property blank. */
export function jxaTask(
	name: string,
	overrides: Record<string, unknown> = {},
): Record<string, unknown> {
	return {
		...{ name, id: `id-${name}`, note: "", completed: false, flagged: false, blocked: false },
		...{ dueDate: null, deferDate: null, plannedDate: null, estimatedMinutes: null },
		...{ completionDate: null, tags: [] },
		...overrides,
	};
}

/** A `whose` for `{ name }` and `{ name: { _contains } }`; like Apple Events, ignores case. */
export function whoseByName(refs: Array<Record<string, unknown>>): CallableFunction {
	return ({ name: wanted }: { name: string | { _contains: string } }) => {
		const matched = refs.filter((ref) => {
			const name = String(raw(ref, "name")).toLowerCase();
			if (typeof wanted === "string") return name === wanted.toLowerCase();
			return name.includes(wanted._contains.toLowerCase());
		});
		return () => matched;
	};
}

/**
 * A mutable JXA project, also known to the fake Omni Automation
 * `Project.byIdentifier`; `inApp` overrides what that one reports. Like the
 * real app, the JXA object has no `parentFolder`. `flattenedTasks` refs are
 * deliberately wrong (see makeDisagreeingList): only batch reads are right.
 * JXA reports the root task's id. `inApp.id` gives the project an in-app id of
 * its own, as OmniFocus does for projects a script creates.
 */
export function makeProject(
	scalars: Record<string, unknown>,
	tasks: Array<Record<string, unknown>> = [],
	inApp: Record<string, unknown> = {},
): Record<string, unknown> {
	const state: Record<string, unknown> = {
		...{ note: "", status: "active status", flagged: false, sequential: false, completed: false },
		...{ dueDate: null, deferDate: null, effectiveDueDate: null, effectiveDeferDate: null },
		...{ completionDate: null, creationDate: null, modificationDate: null, tags: [] },
		...scalars,
	};
	const tags = state.tags as Array<{ name: string }>;
	const project: Record<string, unknown> = {
		flattenedTasks: makeDisagreeingList(
			tasks.map(() => makeJxaObject({ completed: false, dueDate: null })),
			{
				completed: tasks.map((t) => Boolean(t.completed)),
				dueDate: tasks.map((t) => t.dueDate ?? null),
			},
		),
	};
	for (const key of Object.keys(state)) {
		Object.defineProperty(project, key, {
			enumerable: true,
			get: () => () => (key === "tags" ? tags.map((t) => makeJxaObject(t)) : state[key]),
			set: (value) => {
				state[key] = value;
			},
		});
	}
	const inAppId = (inApp.id as { primaryKey: string } | undefined)?.primaryKey ?? state.id;
	const inAppProject = () => ({
		...state,
		id: { primaryKey: state.id },
		parentFolder: null,
		tags: tags.map((t) => ({ name: t.name })),
		flattenedTasks: tasks.map((t) => ({ completed: Boolean(t.completed) })),
		task: { added: state.creationDate, modified: state.modificationDate },
		...inApp,
	});
	projectRegistry.set(inAppId as string, inAppProject);
	rootTaskRegistry.set(state.id as string, inAppProject);
	return project;
}

export interface RunBridgeOptions {
	applicationUnavailable?: boolean;
	/**
	 * Stub for `of.evaluateJavascript` (Omni Automation). The bridge embeds a
	 * JSON payload in every script it runs; the harness extracts it and hands
	 * it to this function, whose return value is what the script "returns".
	 * Throw to simulate Omni Automation itself failing.
	 */
	omniAutomation?: (payload: Record<string, unknown>) => unknown;
	/** Receives every script the bridge passes to `of.evaluateJavascript`. */
	scripts?: string[];
	/** Makes the nested batch read (`projects.flattenedTasks.completed()`) throw. */
	nestedReadThrows?: boolean;
}

/** A JXA value read raw: getter objects (makeJxaObject) are called, plain values pass. */
function raw(obj: unknown, key: string): JxaValue {
	if (!obj || typeof obj !== "object") return undefined;
	const v = (obj as Record<string, unknown>)[key];
	return typeof v === "function" ? (v as () => unknown)() : v;
}

/**
 * An Omni Automation `Task` built from a JXA fixture record: the same task
 * under its Omni Automation property names. JXA booleans the in-app API
 * only exposes as dates (`dropped`, `effectivelyDropped`,
 * `effectivelyCompleted`) become a date or null. `noteText.string` is the JXA
 * note. The in-app `note` differs from it when a note has links: a fixture sets
 * that text as `inAppNote`. `blocked` and `repetitionRule` have no counterpart:
 * the bridge reads `blocked` through JXA and reports `repetitionRule` as null.
 */
function omniTask(r: Record<string, JxaValue>): Record<string, unknown> {
	const stamp = new Date(0);
	const ref = (o: unknown) => {
		const id = raw(o, "id");
		return o ? { id: { primaryKey: id }, name: raw(o, "name") } : null;
	};
	const children = raw(r, "tasks");
	const dropped = !!r.dropped;
	return {
		name: r.name,
		id: { primaryKey: r.id },
		note: r.inAppNote ?? r.note ?? "",
		noteText: { string: r.note ?? "" },
		dueDate: r.dueDate ?? null,
		deferDate: r.deferDate ?? null,
		plannedDate: r.plannedDate ?? null,
		effectiveDueDate: r.effectiveDueDate ?? null,
		effectiveDeferDate: r.effectiveDeferDate ?? null,
		effectivePlannedDate: r.effectivePlannedDate ?? null,
		flagged: r.flagged ?? false,
		effectiveFlagged: r.effectiveFlagged ?? r.flagged ?? false,
		estimatedMinutes: r.estimatedMinutes ?? null,
		completed: r.completed ?? false,
		dropDate: dropped ? stamp : null,
		effectiveDropDate: (r.effectivelyDropped ?? dropped) ? stamp : null,
		effectiveCompletedDate: (r.effectivelyCompleted ?? r.completed) ? stamp : null,
		completionDate: r.completionDate ?? null,
		added: r.creationDate ?? null,
		modified: r.modificationDate ?? null,
		sequential: r.sequential ?? false,
		inInbox: r.inInbox ?? false,
		containingProject: r.containingProject ? { name: raw(r.containingProject, "name") } : null,
		parent: ref(r.parentTask),
		tags: Array.isArray(r.tags) ? r.tags.map((t) => ({ name: raw(t, "name") })) : [],
		children: Array.isArray(children) ? children : [],
	};
}

/** Runs an Omni Automation script the bridge built against fake globals. */
function evaluateOmniScript(script: string): unknown {
	const Task = {
		byIdentifier: (id: string) => {
			const r = registry.get(id);
			if (r) return omniTask(r);
			const project = rootTaskRegistry.get(id);
			return project ? { project: project() } : null;
		},
	};
	const Project = { byIdentifier: (id: string) => projectRegistry.get(id)?.() ?? null };
	return new Function("Task", "Project", `return ${script};`)(Task, Project);
}

/**
 * Evaluate bridge.js against a fake OmniFocus document and dispatch one command.
 * Returns the parsed JSON response the bridge would print.
 */
export function runBridge(
	doc: Record<string, unknown>,
	op: string,
	params: Record<string, unknown> = {},
	opts?: RunBridgeOptions,
): BridgeResponse {
	return runBridgeArgs(doc, [JSON.stringify({ op, params })], undefined, opts);
}

/**
 * Like runBridge, but with raw argv control and optional stdin content —
 * used to exercise the "@stdin" command-passing path. `stdinContent: null`
 * simulates stdin bytes that cannot be decoded as UTF-8 (NSString init
 * returns nil, which ObjC.unwrap turns into undefined).
 */
export function runBridgeArgs(
	doc: Record<string, unknown>,
	args: string[],
	stdinContent?: string | null,
	opts?: RunBridgeOptions,
): BridgeResponse {
	// The current document's tasks win over same-id fixtures of earlier tests.
	for (const value of Object.values(doc)) {
		const elements = (value as { [ELEMENTS]?: Array<Record<string, JxaValue>> } | null)?.[ELEMENTS];
		if (elements) for (const e of elements) register(e);
	}
	const batchDoc: Record<string, unknown> = { ...doc };
	for (const [key, value] of Object.entries(batchDoc)) {
		if (typeof value === "function" && !(ELEMENTS in value))
			batchDoc[key] = withBatchGetters(value, opts?.nestedReadThrows);
	}
	let created = 0;
	// OmniFocus constructors: `of.Task({...})`, `of.InboxTask({...})`. Each
	// returns a mutable object with a fresh id so ops that create records can
	// be exercised without a real document.
	const construct = (props: Record<string, unknown>) => {
		const base = makeMutableJxaObject({
			id: `new-${++created}`,
			completed: false,
			flagged: false,
			...props,
		});
		// A created task can itself be a container: `task.tasks()` lists its
		// children and `task.tasks.push(child)` nests one, as in JXA.
		const children: unknown[] = [];
		const tasks = Object.assign(() => children, { push: (t: unknown) => children.push(t) });
		return new Proxy(base, {
			get: (target, key, receiver) =>
				key === "tasks" ? tasks : Reflect.get(target, key, receiver),
		});
	};
	const app = {
		Task: construct,
		InboxTask: construct,
		Project: (props: Record<string, unknown>) => {
			const n = ++created;
			// An earlier test may have created a task with this id.
			registry.delete(`new-${n}`);
			const inApp = { id: { primaryKey: `new-${n}-project` } };
			return makeProject({ id: `new-${n}`, ...props }, [], inApp);
		},
		RepetitionRule: (props: Record<string, unknown>) => props,
		includeStandardAdditions: false,
		defaultDocument: batchDoc,
		delete: () => undefined,
		evaluateJavascript: (script: string) => {
			opts?.scripts?.push(script);
			if (/format(Task|Project|Completed)Ids/.test(script)) return evaluateOmniScript(script);
			if (!opts?.omniAutomation) throw new Error("Omni Automation is not stubbed in this test");
			const match = /var payload = (.*);\n/.exec(script);
			const payload = match ? (JSON.parse(match[1] as string) as Record<string, unknown>) : {};
			return JSON.stringify(opts.omniAutomation(payload));
		},
	};
	const Application = (name: string) => {
		// Simulates JXA's behavior when the app is not installed
		if (opts?.applicationUnavailable) throw new Error("Application can't be found.");
		if (name !== "OmniFocus") throw new Error(`Unexpected Application: ${name}`);
		return app;
	};
	const dataBlob = { __content: stdinContent };
	const objcStub = {
		import: () => undefined,
		unwrap: (s: { js?: unknown } | undefined) => s?.js,
	};
	const dollarStub = {
		NSFileHandle: { fileHandleWithStandardInput: { readDataToEndOfFile: dataBlob } },
		NSString: {
			alloc: {
				initWithDataEncoding: (d: { __content?: string | null }, _enc: unknown) =>
					d.__content == null ? undefined : { js: d.__content },
			},
		},
		NSUTF8StringEncoding: 4,
	};
	const evaluate = new Function("Application", "ObjC", "$", `${bridgeSource}\nreturn run;`);
	const run = evaluate(Application, objcStub, dollarStub) as (args: string[]) => string;
	return JSON.parse(run(args)) as BridgeResponse;
}
