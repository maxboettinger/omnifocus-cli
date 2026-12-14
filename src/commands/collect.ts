import type { Command } from "commander";
import { unwrapBridgeResponse } from "../core/client.js";
import {
	countLabel,
	formatDateShort,
	formatShortId,
	outputFooter,
	shortIdColumnWidth,
} from "../core/output.js";
import { parseIntOption } from "../core/parsers.js";
import { assignShortIds } from "../core/short-ids.js";
import type { CollectedTask, OmniFocusClient } from "../core/types.js";
import { dim } from "../core/ui/colors.js";
import { runAction } from "./action.js";

export function registerCollectCommand(program: Command, client: OmniFocusClient): void {
	program
		.command("collect")
		.description("Collect recently completed tasks")
		.option("--days <n>", "Number of days to look back (default: 7)", parseIntOption)
		.action(
			runAction(async (ctx) => {
				const data = unwrapBridgeResponse(
					await client.collectCompleted(ctx.opts.days as number | undefined),
				);
				ctx.emit(data, outputCollectedTasks);
			}),
		);
}

function outputCollectedTasks(tasks: CollectedTask[]): void {
	if (tasks.length === 0) {
		outputFooter("No completed tasks found.");
		return;
	}

	const aliases = assignShortIds(tasks.map((t) => t.omnifocus_id));
	const width = shortIdColumnWidth(aliases);
	for (const task of tasks) {
		const shortId = aliases.get(task.omnifocus_id);
		const parts: string[] = [];
		if (shortId != null) parts.push(formatShortId(shortId, width));
		parts.push(task.name);
		if (task.project) parts.push(dim(`[${task.project}]`));
		if (task.tags.length > 0) parts.push(dim(task.tags.join(", ")));
		if (task.completion_date) parts.push(dim(formatDateShort(task.completion_date)));
		console.log(parts.join(" "));
	}
	outputFooter(`\n${countLabel(tasks.length, "completed task")}`);
}
