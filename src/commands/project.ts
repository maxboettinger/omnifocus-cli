import type { Command } from "commander";
import { unwrapBridgeResponse } from "../core/client.js";
import {
	formatProjectDetail,
	outputChanges,
	outputEntityAction,
	outputProjectList,
	outputSuccess,
} from "../core/output.js";
import type {
	OmniFocusClient,
	ProjectCreateOptions,
	ProjectListOptions,
	ProjectUpdateOptions,
} from "../core/types.js";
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
						...(ctx.opts as Omit<ProjectCreateOptions, "name">),
					}),
				);
				ctx.emit(
					data,
					(d) => {
						outputSuccess(`Created project: ${d.project.name}`);
						console.log(formatProjectDetail(d.project));
					},
					"\n1 project created",
				);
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
			const { search, count, activeOnly, limit, ...rest } = ctx.opts as ProjectListOptions;
			const data = unwrapBridgeResponse(
				await client.listProjects({ search, count, activeOnly, limit, ...rest }),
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
			ctx.emit(data, (d) => console.log(formatProjectDetail(d)), "\n1 project");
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
					await client.updateProject({ query: ref, ...(ctx.opts as ProjectUpdateOptions) }),
				);
				ctx.emit(
					data,
					(d) => outputChanges("project", d.project.name, d.changes),
					"1 project updated",
				);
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
			ctx.emit(
				data,
				(d) => outputSuccess(`Renamed project: ${bold(d.oldName)} → ${bold(d.newName)}`),
				"1 project renamed",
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
			ctx.emit(data, (d) => outputEntityAction(d.action, d.name), "1 project deleted");
		}),
	);
}
