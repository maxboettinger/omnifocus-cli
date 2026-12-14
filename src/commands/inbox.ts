import type { Command } from "commander";
import { unwrapBridgeResponse } from "../core/client.js";
import { BridgeError } from "../core/errors.js";
import {
	outputBatchSummary,
	outputChanges,
	outputLimitNotice,
	outputSuccess,
	outputTaskList,
} from "../core/output.js";
import { resolveTaskRef } from "../core/short-ids.js";
import { readJsonArray } from "../core/stdin.js";
import type { InboxProcessOptions, OmniFocusClient } from "../core/types.js";
import { printSummary } from "../core/ui/progress.js";
import { runAction } from "./action.js";
import { limitOption, requireConfirm } from "./options/common.js";
import { readTaskEdits, taskEditOptions } from "./options/task-fields.js";
import { registerTaskAdd } from "./task.js";

interface BatchProcessResult {
	ok: boolean;
	id?: string;
	error?: string;
	changes?: string[];
	taskName?: string;
}

function hasValidId(input: unknown): input is { id: string } {
	if (!input || typeof input !== "object") return false;
	const record = input as Record<string, unknown>;
	return typeof record.id === "string" && record.id.trim().length > 0;
}

function wantsDelete(item: unknown): boolean {
	return Boolean(item && typeof item === "object" && (item as Record<string, unknown>).delete);
}

export function registerInboxCommands(parent: Command, client: OmniFocusClient): void {
	const inbox = parent.command("inbox").alias("i").description("Manage the inbox");

	const list = inbox
		.command("list")
		.alias("l")
		.description("List inbox items")
		.option("--newest-first", "Sort by creation date, newest first, before applying --limit");
	limitOption(list, 50);
	list.action(
		runAction(async (ctx) => {
			const limit = ctx.opts.limit as number;
			const data = unwrapBridgeResponse(
				await client.listInbox(limit, { newestFirst: ctx.opts.newestFirst as boolean | undefined }),
			);
			outputTaskList(data, ctx.format);
			outputLimitNotice(data.length, limit);
		}),
	);

	registerTaskAdd(inbox, client);

	const process_ = inbox
		.command("process")
		.alias("p")
		.description("Process an inbox item")
		.argument("<ref>", "Inbox item, short id or OmniFocus id");
	taskEditOptions(process_)
		.option("--complete", "Mark as complete")
		.option("--delete", "Delete the item")
		.option("--dry-run", "Show what would change without applying")
		.option("--confirm", "Confirm deletion, required with --delete");
	process_.action(
		runAction(async (ctx, ref: string) => {
			const opts = ctx.opts;
			if (opts.delete && !opts.dryRun) requireConfirm(opts, "inbox process --delete");
			const data = unwrapBridgeResponse(
				await client.processInbox({
					id: resolveTaskRef(ref).id ?? ref,
					...readTaskEdits(opts),
					complete: opts.complete as boolean | undefined,
					delete: opts.delete as boolean | undefined,
					dryRun: opts.dryRun as boolean | undefined,
					confirm: opts.confirm as boolean | undefined,
				}),
			);
			ctx.emit(data, (d) => {
				const action = opts.delete ? "Deleted" : opts.complete ? "Completed" : "Processed";
				if (opts.dryRun) outputSuccess("Dry run - changes that would be made:");
				else outputSuccess(`${action} inbox item: ${ref}`);
				if (d.changes && d.changes.length > 0) outputChanges("inbox item", ref, d.changes);
				printSummary(`1 inbox item ${opts.dryRun ? "previewed" : action.toLowerCase()}`);
			});
		}),
	);

	inbox
		.command("process-many")
		.description("Process many inbox items from stdin JSON")
		.option("--confirm", "Confirm deletion of any items with delete true")
		.action(
			runAction(async (ctx) => {
				const items = await readJsonArray<unknown>(
					`echo '[{"id":"id1","project":"Errands"}]' | of inbox process-many`,
					"inbox process objects",
				);
				// Reject the whole batch up front rather than failing partway through.
				if (items.some(wantsDelete)) {
					requireConfirm(ctx.opts, "inbox process-many with delete items");
				}

				const results: BatchProcessResult[] = [];
				for (let i = 0; i < items.length; i++) {
					const item = items[i];
					if (!hasValidId(item)) {
						results.push({ ok: false, error: `Item at index ${i} is missing required field 'id'` });
						continue;
					}
					// Confirm provenance must come from --confirm only; never trust a
					// caller-supplied `confirm` field in stdin JSON.
					const processOptions = {
						...(item as InboxProcessOptions),
						confirm: ctx.opts.confirm === true,
					} as InboxProcessOptions;
					try {
						const data = unwrapBridgeResponse(await client.processInbox(processOptions));
						results.push({
							ok: true,
							id: item.id,
							taskName: data.task?.name,
							changes: data.changes,
						});
					} catch (error) {
						if (error instanceof BridgeError) {
							results.push({ ok: false, id: item.id, error: error.format() });
							continue;
						}
						throw error;
					}
				}

				ctx.emit(results, (r) => {
					const summary = outputBatchSummary(
						"Inbox batch processing completed",
						r.map((item) => ({ ...item, name: item.taskName })),
					);
					if (summary.failed > 0) process.exit(1);
				});
			}),
		);
}
