import type { Command } from "commander";
import { unwrapBridgeResponse } from "../core/client.js";
import {
	formatProjectDetail,
	outputChanges,
	outputEntityAction,
	outputProjectList,
	outputSuccess,
} from "../core/output.js";
import type { OmniFocusClient } from "../core/types.js";
import { bold } from "../core/ui/colors.js";
import { runAction } from "./action.js";
import { listQueryOptions, requireConfirm } from "./options/common.js";
import { projectRefArgument } from "./options/refs.js";

export function registerProjectCommands(parent: Command, client: OmniFocusClient): void {
	const project = parent.command("project").alias("p").description("Manage projects");

	project
		.command("add")
		.alias("a")
		.description("Create a project")
		.argument("<name>", "Project name")
		.option("--folder <folder>", "Parent folder")
		.option("--status <status>", "Project status")
		.option("--sequential", "Make the project sequential")
		.option("--note <text>", "Project note")
		.option("--flag", "Flag the project")
		.action(
			runAction(async (ctx, name: string) => {
				const data = unwrapBridgeResponse(
					await client.createProject({
						name,
						folder: ctx.opts.folder as string | undefined,
						status: ctx.opts.status as string | undefined,
						sequential: ctx.opts.sequential as boolean | undefined,
						note: ctx.opts.note as string | undefined,
						flag: ctx.opts.flag as boolean | undefined,
					}),
				);
				ctx.emit(data, (d) => {
					outputSuccess(`Created project: ${d.project.name}`);
					console.log(formatProjectDetail(d.project));
				});
			}),
		);

	const list = project
		.command("list")
		.alias("l")
		.description("List projects")
		.option("--status <status>", "Filter by status, active|done|onhold|dropped")
		.option("--folder <folder>", "Filter by folder")
		.option("--full", "Verbose output");
	listQueryOptions(list, {
		count: "Include task counts",
		activeOnly: "Show only active projects",
	});
	list.action(
		runAction(async (ctx) => {
			const data = unwrapBridgeResponse(
				await client.listProjects({
					search: ctx.opts.search as string | undefined,
					count: ctx.opts.count as boolean | undefined,
					activeOnly: ctx.opts.activeOnly as boolean | undefined,
					limit: ctx.opts.limit as number | undefined,
					status: ctx.opts.status as string | undefined,
					folder: ctx.opts.folder as string | undefined,
					full: ctx.opts.full as boolean | undefined,
				}),
			);
			outputProjectList(data, ctx.format);
		}),
	);

	const show = project.command("show").alias("s").description("Show project detail");
	projectRefArgument(show);
	show.action(
		runAction(async (ctx, ref: string) => {
			const data = unwrapBridgeResponse(
				await client.getProject(ref, { id: ctx.opts.id as string | undefined }),
			);
			ctx.emit(data, (d) => console.log(formatProjectDetail(d)));
		}),
	);

	const update = project.command("update").alias("u").description("Update a project");
	projectRefArgument(update, "optional");
	update
		.option("--name <name>", "New project name")
		.option("--note <text>", "Project note")
		.option("--note-append <text>", "Append to project note")
		.option("--status <status>", "Project status")
		.option("--folder <folder>", "Parent folder")
		.option("--sequential", "Make the project sequential")
		.option("--parallel", "Make the project parallel")
		.option("--flag", "Flag the project")
		.option("--unflag", "Remove flag from the project")
		.action(
			runAction(async (ctx, ref: string | undefined) => {
				const data = unwrapBridgeResponse(
					await client.updateProject({
						query: ref,
						id: ctx.opts.id as string | undefined,
						name: ctx.opts.name as string | undefined,
						note: ctx.opts.note as string | undefined,
						noteAppend: ctx.opts.noteAppend as string | undefined,
						status: ctx.opts.status as string | undefined,
						folder: ctx.opts.folder as string | undefined,
						sequential: ctx.opts.sequential as boolean | undefined,
						parallel: ctx.opts.parallel as boolean | undefined,
						flag: ctx.opts.flag as boolean | undefined,
						unflag: ctx.opts.unflag as boolean | undefined,
					}),
				);
				ctx.emit(data, (d) => outputChanges("project", d.project.name, d.changes));
			}),
		);

	const rename = project.command("rename").alias("r").description("Rename a project");
	projectRefArgument(rename);
	rename.argument("<new-name>", "New project name");
	rename.action(
		runAction(async (ctx, ref: string, newName: string) => {
			const data = unwrapBridgeResponse(
				await client.renameProject(ref, newName, { id: ctx.opts.id as string | undefined }),
			);
			ctx.emit(data, (d) =>
				outputSuccess(`Renamed project: ${bold(d.oldName)} → ${bold(d.newName)}`),
			);
		}),
	);

	const del = project.command("delete").alias("d").description("Delete a project");
	projectRefArgument(del);
	del.option("--confirm", "Confirm the destructive action, required for safety");
	del.action(
		runAction(async (ctx, ref: string) => {
			requireConfirm(ctx.opts, "project delete");
			const data = unwrapBridgeResponse(
				await client.deleteProject(ref, {
					id: ctx.opts.id as string | undefined,
					confirm: true,
				}),
			);
			ctx.emit(data, (d) => outputEntityAction(d.action, d.name));
		}),
	);
}
