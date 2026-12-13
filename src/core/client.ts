import { executeBridge } from "./bridge.js";
import { BridgeError, matchKnownBridgeFailure } from "./errors.js";
import type { BridgeResponse, OmniFocusClient } from "./types.js";

export function unwrapBridgeResponse<T>(response: BridgeResponse<T>): T {
	if (!response.ok) {
		const known = matchKnownBridgeFailure(response.error);
		throw new BridgeError(known ?? response.error, response.candidates);
	}
	return response.data;
}

const SLOW_OPS = ["forecast", "review", "stats"];
const BULK_PREFIX = "bulk.";

/** Bridge timeout for an op: 30s default, 60s for reports, 120s for bulk. */
export function timeoutFor(op: string): number {
	if (op.startsWith(BULK_PREFIX)) return 120_000;
	return SLOW_OPS.includes(op) ? 60_000 : 30_000;
}

function call<T>(op: string, params: object = {}): Promise<BridgeResponse<T>> {
	return executeBridge<T>(
		{ op, params: params as Record<string, unknown> },
		{ timeoutMs: timeoutFor(op) },
	);
}

export function createClient(): OmniFocusClient {
	return {
		// Tasks
		createTask: (opts) => call("task.create", opts),
		getTask: (query, opts) => call("task.get", { query, ...opts }),
		updateTask: (opts) => call("task.update", opts),
		completeTask: (query, opts) => call("task.complete", { query, ...opts }),
		listTasks: (opts) => call("task.list", opts),
		searchTasks: (query, limit) => call("task.search", { query, limit }),
		applyTag: (query, tags, opts) => call("task.applyTag", { query, tags, ...opts }),
		deleteTask: (query, opts) => call("task.delete", { query, ...opts }),
		listTaskNotifications: (opts) => call("task.notification.list", opts),
		addTaskNotification: (opts) => call("task.notification.add", opts),
		updateTaskNotification: (opts) => call("task.notification.update", opts),
		deleteTaskNotification: (opts) => call("task.notification.delete", opts),
		clearTaskNotifications: (opts) => call("task.notification.clear", opts),

		// Projects
		createProject: (opts) => call("project.create", opts),
		getProject: (query, opts) => call("project.get", { query, ...opts }),
		listProjects: (opts) => call("project.list", opts),
		updateProject: (opts) => call("project.update", opts),
		renameProject: (query, newName, opts) => call("project.rename", { query, newName, ...opts }),
		deleteProject: (query, opts) => call("project.delete", { query, ...opts }),

		// Tags
		createTag: (name) => call("tag.create", { name }),
		listTags: (opts) => call("tag.list", opts),
		renameTag: (oldName, newName) => call("tag.rename", { oldName, newName }),
		deleteTag: (name, opts) => call("tag.delete", { name, ...opts }),
		listTasksByTag: (tagName, limit) => call("tag.tasks", { tagName, limit }),

		// Folders
		createFolder: (name, opts) => call("folder.create", { name, ...opts }),
		listFolders: (opts) => call("folder.list", opts),

		// Inbox
		listInbox: (limit, opts) => call("inbox.list", { limit, ...opts }),
		processInbox: (opts) => call("inbox.process", opts),

		// Views and reports
		forecast: (opts) => call("forecast", opts),
		review: (opts) => call("review", opts),
		stats: () => call("stats"),

		// Bulk
		bulkCreate: (tasks) => call("bulk.create", { tasks }),
		bulkUpdate: (updates) => call("bulk.update", { updates }),
		bulkComplete: (ids, opts) => call("bulk.complete", { ids, ...opts }),

		// Data
		collectCompleted: (days) => call("collect", { days }),
	};
}
