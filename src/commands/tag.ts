import type { Command } from "commander";
import { unwrapBridgeResponse } from "../core/client.js";
import {
	outputEntityAction,
	outputLimitNotice,
	outputSuccess,
	outputTagList,
	outputTaskList,
} from "../core/output.js";
import type { OmniFocusClient, TagListOptions } from "../core/types.js";
import { runAction } from "./action.js";
import { limitOption, listQueryOptions, requireConfirm } from "./options/common.js";

export function registerTagCommands(parent: Command, client: OmniFocusClient): void {
	const tag = parent.command("tag").description("Manage tags").alias("g");

	tag
		.command("add")
		.description("Create a tag")
		.argument("<tag>", "Tag name")
		.action(
			runAction(async (ctx, name: string) => {
				const data = unwrapBridgeResponse(await client.createTag(name));
				ctx.emit(data, (d) => outputSuccess(`Created tag: ${d.name}`), "1 tag created");
			}),
		)
		.alias("a");

	const list = tag.command("list").description("List tags");
	listQueryOptions(list, {
		count: "Include task counts",
		activeOnly: "Show only tags with active tasks",
	});
	list
		.action(
			runAction(async (ctx) => {
				const data = unwrapBridgeResponse(await client.listTags(ctx.opts as TagListOptions));
				outputTagList(data, ctx.format);
			}),
		)
		.alias("l");

	const tasks = tag
		.command("tasks")
		.description("List tasks with this tag")
		.argument("<tag>", "Tag name");
	limitOption(tasks, 50);
	tasks
		.action(
			runAction(async (ctx, name: string) => {
				const limit = ctx.opts.limit as number;
				const data = unwrapBridgeResponse(await client.listTasksByTag(name, limit));
				outputTaskList(data, ctx.format);
				outputLimitNotice(data.length, limit);
			}),
		)
		.alias("t");

	tag
		.command("rename")
		.description("Rename a tag")
		.argument("<tag>", "Current tag name")
		.argument("<new-name>", "New tag name")
		.action(
			runAction(async (ctx, name: string, newName: string) => {
				const data = unwrapBridgeResponse(await client.renameTag(name, newName));
				ctx.emit(
					data,
					(d) => outputSuccess(`Renamed tag from "${d.oldName}" to "${d.newName}"`),
					"1 tag renamed",
				);
			}),
		)
		.alias("r");

	tag
		.command("delete")
		.description("Delete a tag")
		.argument("<tag>", "Tag name")
		.option("--confirm", "Confirm the destructive action, required for safety")
		.action(
			runAction(async (ctx, name: string) => {
				requireConfirm(ctx.opts, "tag delete");
				const data = unwrapBridgeResponse(await client.deleteTag(name, { confirm: true }));
				ctx.emit(data, (d) => outputEntityAction(d.action, d.name), "1 tag deleted");
			}),
		)
		.alias("d");
}
