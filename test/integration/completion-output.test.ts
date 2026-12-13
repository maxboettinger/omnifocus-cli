/** Pins the whole text of the completion scripts, tabs included. */

import { expect, test } from "bun:test";
import { generateCompletionScript } from "../../src/commands/completion.js";
import { buildProgram } from "../../src/program.js";
import { createMockClient } from "../fixtures/mock-client.js";

for (const shell of ["bash", "zsh", "fish"]) {
	test(`completion ${shell} output is unchanged`, () => {
		const script = generateCompletionScript(buildProgram(createMockClient()), shell);
		expect(script).toMatchSnapshot();
	});
}
