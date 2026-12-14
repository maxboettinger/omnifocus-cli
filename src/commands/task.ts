import type { Command } from "commander";
import { unwrapBridgeResponse } from "../core/client.js";
import { BridgeError, CLIError } from "../core/errors.js";
import {
	type DateField,
	countLabel,
	outputChanges,
	outputEntityAction,
	outputError,
	outputJson,
	outputLimitNotice,
	outputMoved,
	outputSuccess,
	outputTaskDetail,
	outputTaskList,
	outputWarnings,
} from "../core/output.js";
import { collectRepeatable, parseIntOption } from "../core/parsers.js";
import { resolveTaskId, resolveTaskRef } from "../core/short-ids.js";
import type { OmniFocusClient, TaskCompleteResult, TaskFilter } from "../core/types.js";
import { printSummary } from "../core/ui/progress.js";
import { runAction } from "./action.js";
import { registerNotificationCommands } from "./notification.js";
import { limitOption, requireConfirm } from "./options/common.js";
import { taskRefArgument } from "./options/refs.js";
import {
	readTaskDates,
	readTaskEdits,
	taskDateOptions,
	taskEditOptions,
} from "./options/task-fields.js";

/**
 * `of task add <name>` — one creator for inbox tasks, project tasks and
 * subtasks: `--project` files it, `--parent`/`--parent-id` nests it, neither
 * lands it in the inbox. Also mounted as `of inbox add` (see ./inbox.ts).
 */
export function registerTaskAdd(parent: Command, client: OmniFocusClient): void {
	const cmd = parent
		.command("add")
		.alias("a")
		.description("Create a task, in the inbox unless --project or --parent is given")
		.argument("<name>", "Task name");
	taskDateOptions(cmd)
		.option("--note <text>", "Task note")
		.option("--tag <name>", "Apply tag, repeatable", collectRepeatable, [])
		.option("--flag", "Flag the task")
		.option("--estimate <minutes>", "Estimated minutes", parseIntOption)
		.option("--project <name>", "Create inside this project")
		.option("--parent <ref>", "Create as a subtask of this task, short id, name or OmniFocus id")
		.option("--parent-id <id>", "Create as a subtask of this task ID")
		.option("--sequential", "Make the task sequential")
		.option("--repeat <rrule>", "Repetition rule")
		.option("--repeat-method <method>", "Repetition method");
	cmd.action(
		runAction(async (ctx, name: string) => {
			const { opts } = ctx;
			const parentRef = resolveTaskRef(
				opts.parent as string | undefined,
				opts.parentId as string | undefined,
			);
			const data = unwrapBridgeResponse(
				await client.createTask({
					name,
					note: opts.note as string | undefined,
					...readTaskDates(opts),
					tags: opts.tag as string[],
					flag: opts.flag as boolean | undefined,
					estimate: opts.estimate as number | undefined,
					project: opts.project as string | undefined,
					parent: parentRef.id ? undefined : parentRef.query,
					parentId: parentRef.id,
					sequential: opts.sequential as boolean | undefined,
					repeat: opts.repeat as string | undefined,
					repeatMethod: opts.repeatMethod as string | undefined,
				}),
			);
			ctx.emit(
				data,
				(d) => {
					outputWarnings(d.warnings);
					outputTaskDetail(d.task, ctx.format);
					if (d.parent) outputSuccess(`Subtask of: ${d.parent.name} [${d.parent.project}]`);
				},
				"\n1 task created",
			);
		}),
	);
}

export function registerTaskCommands(parent: Command, client: OmniFocusClient): void {
	const task = parent.command("task").alias("t").description("Manage tasks");

	registerTaskAdd(task, client);

	const list = task
		.command("list")
		.alias("l")
		.description("List tasks")
		.option(
			"--filter <filter>",
			"Filter type, inbox|available|flagged|due-soon|overdue|all",
			"available",
		);
	limitOption(list, 20);
	list.action(
		runAction(async (ctx) => {
			const limit = ctx.opts.limit as number;
			const tasks = unwrapBridgeResponse(
				await client.listTasks({
					filter: ctx.opts.filter as TaskFilter,
					limit,
					includeNotifications: ctx.format === "json",
				}),
			);
			outputTaskList(tasks, ctx.format);
			outputLimitNotice(tasks.length, limit);
		}),
	);

	taskRefArgument(task.command("show").alias("s").description("Show task detail")).action(
		runAction(async (ctx, ref: string | undefined) => {
			// task.get resolves ids through its byId tier, so a resolved id works as the query.
			const resolved = resolveTaskRef(ref, ctx.opts.id as string | undefined);
			const found = unwrapBridgeResponse(
				await client.getTask(resolved.id ?? (ref as string), { includeNotifications: true }),
			);
			outputTaskDetail(found, ctx.format);
			printSummary("\n1 task");
		}),
	);

	const search = task
		.command("search")
		.alias("f")
		.description("Search tasks by keyword, or look one up by id")
		.argument("[query]", "Search query, omit with --id")
		.option("--id <id>", "Task ID or short id; returns exactly that task");
	limitOption(search, 50);
	search.action(
		runAction(async (ctx, query: string | undefined) => {
			const id = ctx.opts.id as string | undefined;
			if (id) {
				if (query) throw new CLIError("--id cannot be combined with a search query");
				// task.get's byId tier matches regardless of completion state, so an
				// id names its task exactly — no keyword scan, no --limit, and a
				// completed task stays findable even though search hides those.
				const found = unwrapBridgeResponse(await client.getTask(resolveTaskId(id)));
				outputTaskList([found], ctx.format);
				return;
			}
			if (!query) throw new CLIError("Provide a search query or --id");
			const limit = ctx.opts.limit as number;
			const tasks = unwrapBridgeResponse(await client.searchTasks(query, limit));
			outputTaskList(tasks, ctx.format);
			outputLimitNotice(tasks.length, limit);
		}),
	);

	const update = task.command("update").alias("u").description("Update a task");
	taskRefArgument(update);
	taskEditOptions(update)
		.option("--complete", "Mark as complete")
		.option("--incomplete", "Mark as incomplete");
	update.action(
		runAction(async (ctx, ref: string | undefined) => {
			const data = unwrapBridgeResponse(
				await client.updateTask({
					...resolveTaskRef(ref, ctx.opts.id as string | undefined),
					...readTaskEdits(ctx.opts),
					complete: ctx.opts.complete as boolean | undefined,
					incomplete: ctx.opts.incomplete as boolean | undefined,
				}),
			);
			ctx.emit(
				data,
				(d) => outputChanges("task", d.task?.name ?? d.id, d.changes),
				"1 task updated",
			);
		}),
	);

	registerMove(task, client);
	registerComplete(task, client);

	const tag = task.command("tag").alias("g").description("Apply tags to a task");
	taskRefArgument(tag, "required")
		.argument("<tags...>", "Tags to apply")
		.action(
			runAction(async (ctx, ref: string, tags: string[]) => {
				const resolved = resolveTaskRef(ref, ctx.opts.id as string | undefined);
				const data = unwrapBridgeResponse(await client.applyTag(ref, tags, { id: resolved.id }));
				ctx.emit(data, (d) => {
					outputSuccess(`Applied tags to: ${d.name}`);
					outputSuccess(`  Applied: ${d.applied.join(", ")}`);
					printSummary(`${countLabel(d.applied.length, "tag")} applied`);
				});
			}),
		);

	taskRefArgument(task.command("delete").alias("d").description("Delete a task permanently"))
		.option("--confirm", "Confirm the destructive action, required for safety")
		.action(
			runAction(async (ctx, ref: string | undefined) => {
				requireConfirm(ctx.opts, "task delete");
				const resolved = resolveTaskRef(ref, ctx.opts.id as string | undefined);
				const data = unwrapBridgeResponse(
					await client.deleteTask(ref as string, { id: resolved.id, confirm: true }),
				);
				ctx.emit(data, (d) => outputEntityAction(d.action, d.name, d.id), "1 task deleted");
			}),
		);

	registerNotificationCommands(task, client);
}

/**
 * `of task move <ref> [due]` (also `of t move`). Reschedules a task: the
 * positional date sets the due date; `--defer` / `--planned` set the other
 * fields and can be combined.
 * Dates accept anything OmniFocus's own date fields accept ("tomorrow",
 * "fri 5pm", "2d", "10.9.") plus ISO forms; `clear` removes a date. The
 * bridge resolves, stores and reads back every date, so the confirmation
 * shows what OmniFocus actually holds.
 */
function registerMove(parent: Command, client: OmniFocusClient): void {
	const cmd = parent
		.command("move")
		.alias("m")
		.description("Reschedule a task due, defer or planned date");
	taskRefArgument(cmd);
	cmd.argument("[due]", "New due date, e.g. tomorrow, 'fri 5pm', 2d, 2026-09-10, clear");
	taskDateOptions(cmd, { fields: ["defer", "planned"], clearable: true });
	cmd.action(
		runAction(async (ctx, ...positionals: (string | undefined)[]) => {
			const explicitId = ctx.opts.id as string | undefined;
			// With --id the task is already known, so a sole positional is the date:
			// `of move --id abc tomorrow`. Otherwise positionals are <ref> [due].
			const given = positionals.filter((p): p is string => p !== undefined);
			const [ref, due] = explicitId && given.length === 1 ? [undefined, given[0]] : positionals;
			const defer = ctx.opts.defer as string | undefined;
			const planned = ctx.opts.planned as string | undefined;
			if (!due && !defer && !planned) {
				throw new CLIError(
					"Nothing to move: give a due date (e.g. `of move 42 tomorrow`) and/or --defer/--planned",
				);
			}

			const resolved = resolveTaskRef(ref, explicitId);
			const response = await client.updateTask({
				query: ref as string,
				id: resolved.id,
				due,
				defer,
				planned,
			});
			const data = unwrapBridgeResponse(response);

			ctx.emit(
				data,
				(d) => {
					const fields: DateField[] = [];
					if (due) fields.push("due");
					if (defer) fields.push("defer");
					if (planned) fields.push("planned");
					outputMoved(d.task, fields);
				},
				"1 task moved",
			);
		}),
	);
}

type RefOutcome =
	| { ref: string | undefined; ok: true; data: TaskCompleteResult }
	| { ref: string | undefined; ok: false; error: BridgeError };

/**
 * `of task complete <refs...>` (also `of t complete`). Each reference is
 * resolved and completed through the single-task `task.complete` op so
 * every one of them keeps the full semantics: short-id aliases, fuzzy
 * names, disambiguation candidates and the "already completed" hint.
 */
function registerComplete(parent: Command, client: OmniFocusClient): void {
	const cmd = parent.command("complete").alias("c").description("Complete one or more tasks");
	taskRefArgument(cmd, "variadic");
	cmd.option("--incomplete", "Mark as incomplete instead");
	cmd.action(
		runAction(async (ctx, refs: string[]) => {
			const explicitId = ctx.opts.id as string | undefined;
			const incomplete = ctx.opts.incomplete as boolean | undefined;
			if (refs.length > 1 && explicitId) {
				throw new CLIError("--id can only be combined with a single task reference");
			}

			const completeOne = async (ref: string | undefined): Promise<RefOutcome> => {
				const resolved = resolveTaskRef(ref, explicitId);
				try {
					const response = await client.completeTask(ref as string, {
						id: resolved.id,
						incomplete,
					});
					return { ref, ok: true, data: unwrapBridgeResponse(response) };
				} catch (error) {
					if (error instanceof BridgeError) return { ref, ok: false, error };
					throw error;
				}
			};

			// Single reference: unchanged contract (bare object / plain error).
			if (refs.length <= 1) {
				const outcome = await completeOne(refs[0]);
				if (!outcome.ok) throw outcome.error;
				ctx.emit(outcome.data, confirm, `1 task ${completionLabel(outcome.data)}`);
				return;
			}

			// Several references: report every one, then fail if any failed.
			const results: unknown[] = [];
			let failed = 0;
			for (const ref of refs) {
				const outcome = await completeOne(ref);
				if (outcome.ok) {
					results.push({ ref, ok: true, ...outcome.data });
				} else {
					failed++;
					const { message, candidates } = outcome.error;
					results.push({
						ref,
						ok: false,
						error: message,
						...(candidates && candidates.length > 0 ? { candidates } : {}),
					});
				}
				if (ctx.format === "human") {
					if (outcome.ok) confirm(outcome.data);
					else outputError(outcome.error, false);
				}
			}

			if (ctx.format === "json") outputJson(results);
			else {
				const action = incomplete ? "marked incomplete" : "completed";
				const failures = failed ? `, ${failed} failed` : "";
				printSummary(`${countLabel(refs.length - failed, "task")} ${action}${failures}`);
			}

			if (failed) process.exit(1);
		}),
	);
}

function completionLabel(data: TaskCompleteResult): string {
	return data.action === "completed" ? "completed" : "marked incomplete";
}

function confirm(data: TaskCompleteResult): void {
	outputEntityAction(completionLabel(data), data.name, data.id);
}
