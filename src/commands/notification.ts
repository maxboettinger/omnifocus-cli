import type { Command } from "commander";
import { unwrapBridgeResponse } from "../core/client.js";
import { CLIError } from "../core/errors.js";
import { countLabel, outputFooter, outputSuccess } from "../core/output.js";
import { parseDurationOrClear, parseDurationToSeconds } from "../core/parsers.js";
import { resolveTaskRef } from "../core/short-ids.js";
import type { OFTaskNotification, OmniFocusClient } from "../core/types.js";
import { printSummary } from "../core/ui/progress.js";
import { runAction } from "./action.js";
import { requireConfirm } from "./options/common.js";
import { taskRefArgument } from "./options/refs.js";

function formatNotification(notification: OFTaskNotification): string {
	const parts: string[] = [notification.kind];
	if (notification.absoluteFireDate) parts.push(`at ${notification.absoluteFireDate}`);
	if (notification.relativeFireOffsetSeconds != null) {
		parts.push(`offset ${notification.relativeFireOffsetSeconds}s`);
	}
	if (notification.repeatIntervalSeconds != null) {
		parts.push(`repeat ${notification.repeatIntervalSeconds}s`);
	}
	return `- ${notification.id}: ${parts.join(", ")}`;
}

export function registerNotificationCommands(parent: Command, client: OmniFocusClient): void {
	const noun = parent.command("notification").alias("n").description("Manage task notifications");

	taskRefArgument(
		noun.command("list").alias("l").description("List notifications for a task"),
	).action(
		runAction(async (ctx, ref: string | undefined) => {
			const data = unwrapBridgeResponse(
				await client.listTaskNotifications({
					...resolveTaskRef(ref, ctx.opts.id as string | undefined),
				}),
			);
			ctx.emit(data, () => {
				outputSuccess(`Notifications for: ${data.taskName}`);
				if (data.notifications.length === 0) {
					outputFooter("No notifications found.");
					return;
				}
				for (const n of data.notifications) console.log(formatNotification(n));
				printSummary(`\n${countLabel(data.notifications.length, "notification")}`);
			});
		}),
	);

	taskRefArgument(noun.command("add").alias("a").description("Add a notification to a task"))
		.option("--kind <kind>", "Notification kind (absolute|due-relative)")
		.option("--at <date>", "Absolute fire date (required for absolute)")
		.option(
			"--offset <duration>",
			"Relative offset (required for due-relative, e.g. -1h30m)",
			parseDurationToSeconds,
		)
		.option(
			"--repeat <duration>",
			"Repeat interval duration (e.g. 1h, 30m, 1h30m)",
			parseDurationToSeconds,
		)
		.action(
			runAction(async (ctx, ref: string | undefined) => {
				const kind = ctx.opts.kind as string;
				const at = ctx.opts.at as string | undefined;
				const offsetSeconds = ctx.opts.offset as number | undefined;
				const repeatSeconds = ctx.opts.repeat as number | undefined;
				if (kind !== "absolute" && kind !== "due-relative") {
					throw new CLIError("--kind must be one of: absolute, due-relative");
				}
				if (kind === "absolute" && !at) {
					throw new CLIError("--at is required when --kind absolute is used");
				}
				if (kind === "absolute" && offsetSeconds != null) {
					throw new CLIError("--offset cannot be used with --kind absolute");
				}
				if (kind === "due-relative" && offsetSeconds == null) {
					throw new CLIError("--offset is required when --kind due-relative is used");
				}
				if (kind === "due-relative" && at) {
					throw new CLIError("--at cannot be used with --kind due-relative");
				}
				if (repeatSeconds != null && repeatSeconds < 0) {
					throw new CLIError("--repeat must be a non-negative duration");
				}
				const data = unwrapBridgeResponse(
					await client.addTaskNotification({
						...resolveTaskRef(ref, ctx.opts.id as string | undefined),
						kind,
						at,
						offsetSeconds,
						repeatSeconds,
					}),
				);
				ctx.emit(
					data,
					() => outputSuccess(`Added notification ${data.notification.id} to: ${data.taskName}`),
					"1 notification added",
				);
			}),
		);

	taskRefArgument(noun.command("update").alias("u").description("Update a task notification"))
		.option("--notification-id <id>", "Notification ID")
		.option("--at <date>", "Absolute fire date")
		.option("--offset <duration>", "Relative offset duration", parseDurationToSeconds)
		.option("--repeat <duration|clear>", "Repeat duration or 'clear'", parseDurationOrClear)
		.action(
			runAction(async (ctx, ref: string | undefined) => {
				const notificationId = ctx.opts.notificationId as string;
				const at = ctx.opts.at as string | undefined;
				const offsetSeconds = ctx.opts.offset as number | undefined;
				const repeatSeconds = ctx.opts.repeat as number | "clear" | undefined;

				if (!notificationId) {
					throw new CLIError("--notification-id is required");
				}
				if (at == null && offsetSeconds == null && repeatSeconds == null) {
					throw new CLIError("At least one update is required: --at, --offset, or --repeat");
				}
				if (typeof repeatSeconds === "number" && repeatSeconds < 0) {
					throw new CLIError("--repeat must be a non-negative duration or 'clear'");
				}

				const data = unwrapBridgeResponse(
					await client.updateTaskNotification({
						...resolveTaskRef(ref, ctx.opts.id as string | undefined),
						notificationId,
						at,
						offsetSeconds,
						repeatSeconds,
					}),
				);
				ctx.emit(
					data,
					() => outputSuccess(`Updated notification ${data.notification.id} on: ${data.taskName}`),
					"1 notification updated",
				);
			}),
		);

	taskRefArgument(noun.command("delete").alias("d").description("Delete a task notification"))
		.option("--notification-id <id>", "Notification ID")
		.action(
			runAction(async (ctx, ref: string | undefined) => {
				const notificationId = ctx.opts.notificationId as string;
				if (!notificationId) {
					throw new CLIError("--notification-id is required");
				}
				const data = unwrapBridgeResponse(
					await client.deleteTaskNotification({
						...resolveTaskRef(ref, ctx.opts.id as string | undefined),
						notificationId,
					}),
				);
				ctx.emit(
					data,
					() => outputSuccess(`Deleted notification ${data.deletedId} from: ${data.taskName}`),
					"1 notification deleted",
				);
			}),
		);

	taskRefArgument(
		noun.command("clear").alias("c").description("Delete all notifications from a task"),
	)
		.option("--confirm", "Confirm deletion of all notifications")
		.action(
			runAction(async (ctx, ref: string | undefined) => {
				requireConfirm(ctx.opts, "task notification clear");
				const data = unwrapBridgeResponse(
					await client.clearTaskNotifications({
						...resolveTaskRef(ref, ctx.opts.id as string | undefined),
						confirm: true,
					}),
				);
				ctx.emit(
					data,
					() => outputSuccess(`Cleared ${data.cleared} notification(s) from: ${data.taskName}`),
					`${countLabel(data.cleared, "notification")} cleared`,
				);
			}),
		);
}
