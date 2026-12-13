/**
 * OmniFocusClient implementation backed by the JXA bridge.
 *
 * This is the real implementation used in production. Tests inject
 * a mock client that satisfies the same OmniFocusClient interface.
 */

import { executeBridge } from "./bridge.js";
import { BridgeError, matchKnownBridgeFailure } from "./errors.js";
import type {
	BridgeResponse,
	BulkCreateInput,
	BulkUpdateInput,
	FolderListOptions,
	ForecastOptions,
	InboxProcessOptions,
	OmniFocusClient,
	ProjectCreateOptions,
	ProjectListOptions,
	ProjectUpdateOptions,
	ReviewOptions,
	TagListOptions,
	TaskCreateOptions,
	TaskListOptions,
	TaskNotificationAddOptions,
	TaskNotificationClearOptions,
	TaskNotificationDeleteOptions,
	TaskNotificationListOptions,
	TaskNotificationUpdateOptions,
	TaskUpdateOptions,
} from "./types.js";

/**
 * Unwrap a BridgeResponse: return data on success, throw BridgeError on failure.
 */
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
		createTask: (opts: TaskCreateOptions) => call("task.create", opts),
		getTask: (
			query: string,
			opts?: { searchCompleted?: boolean; includeNotifications?: boolean },
		) => call("task.get", { query, ...opts }),
		updateTask: (opts: TaskUpdateOptions) => call("task.update", opts),
		completeTask: (query: string, opts?: { id?: string; incomplete?: boolean }) =>
			call("task.complete", { query, ...opts }),
		listTasks: (opts: TaskListOptions) => call("task.list", opts),
		searchTasks: (query: string, limit?: number) => call("task.search", { query, limit }),
		applyTag: (query: string, tags: string[], opts?: { id?: string }) =>
			call("task.applyTag", { query, tags, ...opts }),
		deleteTask: (query: string, opts?: { id?: string; confirm?: boolean }) =>
			call("task.delete", { query, ...opts }),
		listTaskNotifications: (opts: TaskNotificationListOptions) =>
			call("task.notification.list", opts),
		addTaskNotification: (opts: TaskNotificationAddOptions) => call("task.notification.add", opts),
		updateTaskNotification: (opts: TaskNotificationUpdateOptions) =>
			call("task.notification.update", opts),
		deleteTaskNotification: (opts: TaskNotificationDeleteOptions) =>
			call("task.notification.delete", opts),
		clearTaskNotifications: (opts: TaskNotificationClearOptions) =>
			call("task.notification.clear", opts),

		// Projects
		createProject: (opts: ProjectCreateOptions) => call("project.create", opts),
		getProject: (query: string, opts?: { id?: string }) => call("project.get", { query, ...opts }),
		listProjects: (opts: ProjectListOptions) => call("project.list", opts),
		updateProject: (opts: ProjectUpdateOptions) => call("project.update", opts),
		renameProject: (query: string, newName: string, opts?: { id?: string }) =>
			call("project.rename", { query, newName, ...opts }),
		deleteProject: (query: string, opts?: { id?: string; confirm?: boolean }) =>
			call("project.delete", { query, ...opts }),

		// Tags
		createTag: (name: string) => call("tag.create", { name }),
		listTags: (opts: TagListOptions) => call("tag.list", opts),
		renameTag: (oldName: string, newName: string) => call("tag.rename", { oldName, newName }),
		deleteTag: (name: string, opts?: { confirm?: boolean }) =>
			call("tag.delete", { name, ...opts }),
		listTasksByTag: (tagName: string, limit?: number) => call("tag.tasks", { tagName, limit }),

		// Folders
		createFolder: (name: string, opts?: { parent?: string }) =>
			call("folder.create", { name, ...opts }),
		listFolders: (opts: FolderListOptions) => call("folder.list", opts),

		// Inbox
		listInbox: (limit?: number, opts?: { newestFirst?: boolean }) =>
			call("inbox.list", { limit, ...opts }),
		processInbox: (opts: InboxProcessOptions) => call("inbox.process", opts),

		// Views and reports
		forecast: (opts: ForecastOptions) => call("forecast", opts),
		review: (opts: ReviewOptions) => call("review", opts),
		stats: () => call("stats"),

		// Bulk
		bulkCreate: (tasks: BulkCreateInput[]) => call("bulk.create", { tasks }),
		bulkUpdate: (updates: BulkUpdateInput[]) => call("bulk.update", { updates }),
		bulkComplete: (ids: string[], opts?: { incomplete?: boolean }) =>
			call("bulk.complete", { ids, ...opts }),

		// Data
		collectCompleted: (days?: number) => call("collect", { days }),
	};
}
