/**
 * Stdin-reading commands must fail fast with a usage hint when stdin is an
 * interactive terminal, instead of hanging forever waiting for EOF.
 */

import { describe, expect, test } from "bun:test";
import { withStdin } from "../helpers/env.js";
import { runCommand } from "../helpers/run.js";

function runWithTtyStdin(argv: string[]) {
	return withStdin({ isTTY: true }, () => runCommand(argv));
}

describe("stdin TTY guard", () => {
	// All stdin-driven verbs (bulk add/update/complete, inbox process-many)
	// run through runAction, which catches the CLIError thrown by
	// readJsonArray/readStdin and reports it via outputError + process.exit
	// instead of letting it propagate as a rejection.
	const cases: Array<{
		name: string;
		argv: string[];
	}> = [
		{ name: "bulk add", argv: ["bulk", "add"] },
		{ name: "bulk update", argv: ["bulk", "update"] },
		{ name: "bulk complete", argv: ["bulk", "complete"] },
		{ name: "inbox process-many", argv: ["inbox", "process-many"] },
	];

	for (const { name, argv } of cases) {
		test(`${name} errors immediately when stdin is a TTY`, async () => {
			const { stderr, exitCode } = await runWithTtyStdin(argv);
			expect(exitCode).toBe(1);
			expect(stderr.some((line) => /No input on stdin.*\| of /s.test(line))).toBeTrue();
		});
	}
});
