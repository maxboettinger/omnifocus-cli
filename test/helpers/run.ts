/**
 * The single CLI test harness: run argv through the real `buildProgram`
 * against a mock client and capture what it printed. Every command gets
 * exitOverride(), console.log/console.error are captured into arrays and
 * process.exit is stubbed so `exitCode` can be asserted instead of the process actually exiting.
 * `runCommandWithStdin` layers stdin piping on top for stdin-driven verbs
 * (bulk add/update/complete, inbox process-many).
 *
 * Integration test files import this rather than building their own copy.
 */

import { Readable } from "node:stream";
import type { Command } from "commander";
import type { OmniFocusClient } from "../../src/core/types.js";
import { buildProgram } from "../../src/program.js";
import { createMockClient } from "../fixtures/mock-client.js";
import { withStdin } from "./env.js";

function eachCommand(cmd: Command, fn: (c: Command) => void): void {
	fn(cmd);
	for (const sub of cmd.commands) eachCommand(sub, fn);
}

export interface RunResult {
	client: OmniFocusClient;
	stdout: string[];
	stderr: string[];
	exitCode: number | undefined;
}

export async function runCommand(argv: string[], client?: OmniFocusClient): Promise<RunResult> {
	const c = client ?? createMockClient();
	const program = buildProgram(c);
	eachCommand(program, (cmd) => cmd.exitOverride());

	const stdout: string[] = [];
	const stderr: string[] = [];
	const origLog = console.log;
	const origErr = console.error;
	const origExit = process.exit;
	let exitCode: number | undefined;
	console.log = (...args: unknown[]) => {
		stdout.push(args.map(String).join(" "));
	};
	console.error = (...args: unknown[]) => {
		stderr.push(args.map(String).join(" "));
	};
	process.exit = ((code?: number) => {
		exitCode = code;
	}) as never;
	try {
		await program.parseAsync(argv, { from: "user" });
	} finally {
		console.log = origLog;
		console.error = origErr;
		process.exit = origExit;
	}
	return { client: c, stdout, stderr, exitCode };
}

/** `runCommand` with `stdinText` piped in as the command's stdin. */
export function runCommandWithStdin(
	argv: string[],
	stdinText: string,
	client?: OmniFocusClient,
): Promise<RunResult> {
	return withStdin(Readable.from([Buffer.from(stdinText)]), () => runCommand(argv, client));
}
