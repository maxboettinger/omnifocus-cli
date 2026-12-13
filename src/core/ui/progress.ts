/**
 * Nothing is drawn unless both gates are open: setProgressEnabled(true), off by
 * default so a JSON run never shows chrome, and isInteractive(stream).
 */

import type { Writable } from "node:stream";
import type { OmniFocusClient } from "../types.js";
import { type TerminalStream, isInteractive } from "./terminal.js";

interface ProgressStream extends TerminalStream {
	write(chunk: string): boolean;
	columns?: number;
	cursorTo?(x: number, y?: number): boolean;
	moveCursor?(dx: number, dy: number): boolean;
	clearLine?(dir: -1 | 0 | 1): boolean;
}

type ProgressLabels = Partial<Record<keyof OmniFocusClient, string>>;

const DEFAULT_PROGRESS_LABEL = "Talking to OmniFocus…";

const PROGRESS_LABELS: ProgressLabels = {
	forecast: "Building forecast…",
	review: "Gathering projects for review…",
	stats: "Computing statistics…",
	collectCompleted: "Collecting completed tasks…",
	bulkCreate: "Creating tasks…",
	bulkUpdate: "Updating tasks…",
	bulkComplete: "Completing tasks…",
	listTasks: "Loading tasks…",
	searchTasks: "Searching tasks…",
	listInbox: "Loading inbox…",
	listProjects: "Loading projects…",
	listTags: "Loading tags…",
	listFolders: "Loading folders…",
	listTasksByTag: "Loading tagged tasks…",
};

let progressEnabled = false;

export function setProgressEnabled(enabled: boolean): void {
	progressEnabled = enabled;
}

interface ActiveSpinner {
	stop(): unknown;
}

async function startSpinner(text: string, stream: ProgressStream): Promise<ActiveSpinner> {
	// Lazy: the JSON path must never pay for (or be affected by) this module.
	const { default: yoctoSpinner } = await import("yocto-spinner");
	return yoctoSpinner({ text, stream: stream as unknown as Writable }).start();
}

export function withProgress(
	client: OmniFocusClient,
	opts: { stream?: ProgressStream } = {},
): OmniFocusClient {
	const stream = opts.stream ?? process.stderr;

	return new Proxy(client, {
		get(target, prop, receiver) {
			const value = Reflect.get(target, prop, receiver);
			if (typeof value !== "function") return value;
			const method = value as (...args: unknown[]) => Promise<unknown>;
			const label = PROGRESS_LABELS[prop as keyof OmniFocusClient] ?? DEFAULT_PROGRESS_LABEL;
			return async (...args: unknown[]) => {
				if (!progressEnabled || !isInteractive(stream)) return method.apply(target, args);
				// The spinner is cleared (never persisted) on success and failure.
				const spinner = await startSpinner(label, stream);
				try {
					return await method.apply(target, args);
				} finally {
					spinner.stop();
				}
			};
		},
	});
}
