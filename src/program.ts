/**
 * Program assembly — builds the Commander program with all command groups.
 *
 * Kept separate from the executable entry point (index.ts) so tests can
 * construct the full program without triggering argv parsing.
 */

import { Command } from "commander";
import pkg from "../package.json" with { type: "json" };
import { registerBulkCommands } from "./commands/bulk.js";
import { registerCollectCommand } from "./commands/collect.js";
import { registerCompletionCommand } from "./commands/completion.js";
import { registerFolderCommands } from "./commands/folder.js";
import { registerForecastCommand } from "./commands/forecast.js";
import { registerInboxCommands } from "./commands/inbox.js";
import { registerProjectCommands } from "./commands/project.js";
import { registerReviewCommand } from "./commands/review.js";
import { registerStatsCommand } from "./commands/stats.js";
import { registerTagCommands } from "./commands/tag.js";
import { registerTaskCommands } from "./commands/task.js";
import { resolveFormat } from "./core/output.js";
import type { OmniFocusClient } from "./core/types.js";
import { setProgressEnabled } from "./core/ui/progress.js";

/** @param client - the OmniFocus seam (real or mock) */
export function buildProgram(client: OmniFocusClient, elapsedMs?: () => number): Command {
	const program = new Command();

	program
		.name("of")
		.description("Professional CLI for OmniFocus task management")
		.version(pkg.version)
		.option("--json", "Output in JSON format");

	// Progress chrome (spinner and elapsed time on stderr) is opt-in per invocation: it is
	// allowed only when the resolved output format is human. JSON runs —
	// explicit --json, piped stdout, agent harnesses — never see it.
	program.hook("preAction", (_thisCommand, actionCommand) => {
		const json = actionCommand.optsWithGlobals().json as boolean | undefined;
		setProgressEnabled(resolveFormat(json) === "human", elapsedMs);
	});

	registerTaskCommands(program, client);
	registerProjectCommands(program, client);
	registerTagCommands(program, client);
	registerFolderCommands(program, client);
	registerInboxCommands(program, client);
	registerBulkCommands(program, client);
	registerForecastCommand(program, client);
	registerReviewCommand(program, client);
	registerStatsCommand(program, client);
	registerCollectCommand(program, client);
	registerCompletionCommand(program);

	return program;
}
