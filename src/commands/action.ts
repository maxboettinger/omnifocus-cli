// Commander invokes actions as (...positionals, opts, cmd).

import type { Command } from "commander";
import { CLIError } from "../core/errors.js";
import { outputError, outputJson, resolveFormat } from "../core/output.js";
import type { OutputFormat } from "../core/types.js";
import { printSummary } from "../core/ui/progress.js";

export interface ActionContext {
	/** "json" when --json was passed or stdout is piped. */
	format: OutputFormat;
	/** Local options only, no globals. */
	opts: Record<string, unknown>;
	emit<T>(data: T, human: (data: T) => void, summary?: string): void;
}

export type ActionHandler<A extends unknown[]> = (
	ctx: ActionContext,
	...positionals: A
) => Promise<void> | void;

export function runAction<A extends unknown[]>(
	handler: ActionHandler<A>,
): (...args: unknown[]) => Promise<void> {
	return async (...args: unknown[]) => {
		const cmd = args.pop() as Command;
		const opts = args.pop() as Record<string, unknown>;
		const format = resolveFormat(cmd.optsWithGlobals().json as boolean | undefined);
		const emit = <T>(data: T, human: (data: T) => void, summary?: string): void => {
			if (format === "json") outputJson(data);
			else {
				human(data);
				if (summary) printSummary(summary);
			}
		};
		try {
			await handler({ format, opts, emit }, ...(args as A));
		} catch (error) {
			if (error instanceof CLIError) {
				outputError(error);
				process.exit(error.exitCode);
				return;
			}
			throw error;
		}
	};
}
