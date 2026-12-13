import type { Command } from "commander";
import { unwrapBridgeResponse } from "../core/client.js";
import { outputFolderList, outputSuccess } from "../core/output.js";
import type { OmniFocusClient } from "../core/types.js";
import { runAction } from "./action.js";
import { listQueryOptions } from "./options/common.js";

export function registerFolderCommands(parent: Command, client: OmniFocusClient): void {
	const folder = parent.command("folder").alias("f").description("Manage folders");

	folder
		.command("add")
		.alias("a")
		.description("Create a folder")
		.argument("<folder>", "Folder name")
		.option("--parent <folder>", "Parent folder name")
		.action(
			runAction(async (ctx, name: string) => {
				const data = unwrapBridgeResponse(
					await client.createFolder(name, { parent: ctx.opts.parent as string | undefined }),
				);
				ctx.emit(data, (d) => {
					const parentInfo = d.parentFolder ? ` in ${d.parentFolder}` : "";
					outputSuccess(`Created folder: ${d.name}${parentInfo}`);
				});
			}),
		);

	const list = folder.command("list").alias("l").description("List folders");
	listQueryOptions(list, { count: "Include project counts" });
	list.action(
		runAction(async (ctx) => {
			const data = unwrapBridgeResponse(
				await client.listFolders({
					search: ctx.opts.search as string | undefined,
					count: ctx.opts.count as boolean | undefined,
					limit: ctx.opts.limit as number | undefined,
				}),
			);
			outputFolderList(data, ctx.format);
		}),
	);
}
