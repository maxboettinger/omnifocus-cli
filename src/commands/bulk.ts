import type { Command } from "commander";
import { unwrapBridgeResponse } from "../core/client.js";
import { outputBatchSummary } from "../core/output.js";
import { readJsonArray } from "../core/stdin.js";
import type {
	BridgeResponse,
	BulkCreateInput,
	BulkResult,
	BulkUpdateInput,
	OmniFocusClient,
} from "../core/types.js";
import { runAction } from "./action.js";

interface BulkVerb<T = unknown> {
	name: string;
	alias: string;
	description: string;
	example: string;
	itemLabel: string;
	validate: (item: T, index: number) => string | undefined;
	run: (items: T[], incomplete: boolean | undefined) => Promise<BridgeResponse<BulkResult[]>>;
	title: (incomplete: boolean | undefined) => string;
	/** Exit 1 on partial items too, not only on failed ones. */
	failOnPartial?: boolean;
	incompleteFlag?: boolean;
}

/** Erases the item type so differently typed verbs share one table. */
const verb = <T>(v: BulkVerb<T>): BulkVerb => v as unknown as BulkVerb;

export function registerBulkCommands(parent: Command, client: OmniFocusClient): void {
	const bulk = parent.command("bulk").description("Bulk operations from stdin JSON").alias("b");

	const verbs = [
		verb({
			name: "add",
			alias: "a",
			description: "Create tasks from stdin JSON",
			example: `echo '[{"name":"Task 1"}]' | of bulk add`,
			itemLabel: "task objects",
			validate: (task: BulkCreateInput, i: number) =>
				task && typeof task === "object" && task.name
					? undefined
					: `Task at index ${i} is missing required field 'name'`,
			run: (tasks: BulkCreateInput[]) => client.bulkCreate(tasks),
			title: () => "Bulk create completed",
			failOnPartial: true,
		}),
		verb({
			name: "update",
			alias: "u",
			description: "Update tasks from stdin JSON",
			example: `echo '[{"id":"abc","due":"2026-04-01"}]' | of bulk update`,
			itemLabel: "update objects",
			validate: (update: BulkUpdateInput, i: number) =>
				update && typeof update === "object" && update.id
					? undefined
					: `Update object at index ${i} is missing required field 'id'`,
			run: (updates: BulkUpdateInput[]) => client.bulkUpdate(updates),
			title: () => "Bulk update completed",
		}),
		verb({
			name: "complete",
			alias: "c",
			description: "Complete tasks from stdin JSON",
			example: `echo '["id1","id2"]' | of bulk complete`,
			itemLabel: "task ID strings",
			validate: (id: string, i: number) =>
				typeof id === "string" && id.trim()
					? undefined
					: `Task ID at index ${i} must be a non-empty string`,
			run: (ids: string[], incomplete) => client.bulkComplete(ids, { incomplete }),
			title: (incomplete) => `Bulk ${incomplete ? "incomplete" : "complete"} completed`,
			incompleteFlag: true,
		}),
	];

	for (const v of verbs) {
		const cmd = bulk.command(v.name).description(v.description);
		if (v.incompleteFlag) cmd.option("--incomplete", "Mark tasks as incomplete instead");
		cmd
			.action(
				runAction(async (ctx) => {
					const incomplete = ctx.opts.incomplete as boolean | undefined;
					const items = await readJsonArray<unknown>(v.example, v.itemLabel, v.validate);
					const results = unwrapBridgeResponse(await v.run(items, incomplete));
					ctx.emit(results, (r) => {
						const summary = outputBatchSummary(v.title(incomplete), r);
						if (summary.failed > 0 || (v.failOnPartial && summary.partial > 0)) process.exit(1);
					});
				}),
			)
			.alias(v.alias);
	}
}
