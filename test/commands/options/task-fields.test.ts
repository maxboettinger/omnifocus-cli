import { describe, expect, test } from "bun:test";
import type { Command } from "commander";
import {
	readTaskDates,
	readTaskEdits,
	taskDateOptions,
	taskEditOptions,
} from "../../../src/commands/options/task-fields.js";
import { parseCommand } from "../../helpers/parse.js";

describe("taskDateOptions", () => {
	test("declares all three dates by default", () => {
		const { opts } = parseCommand(
			(cmd) => taskDateOptions(cmd),
			["--due", "tomorrow", "--defer", "mon", "--planned", "thu"],
		);
		expect(readTaskDates(opts)).toEqual({ due: "tomorrow", defer: "mon", planned: "thu" });
	});

	test("restricts to the requested fields", () => {
		expect(() =>
			parseCommand((cmd) => taskDateOptions(cmd, { fields: ["defer", "planned"] }), ["--due", "x"]),
		).toThrow();
	});

	test("clearable mode accepts clear as a date value", () => {
		let capturedCmd: Command | undefined;
		const { opts } = parseCommand(
			(cmd) => {
				capturedCmd = cmd;
				taskDateOptions(cmd, { clearable: true });
			},
			["--due", "clear"],
		);
		expect(readTaskDates(opts).due).toBe("clear");
		expect(capturedCmd?.helpInformation()).toContain("or clear to remove");
	});
});

describe("taskEditOptions / readTaskEdits", () => {
	test("maps every edit flag, including clear values", () => {
		const { opts } = parseCommand(
			(cmd) => taskEditOptions(cmd),
			[
				"--name",
				"New",
				"--note-append",
				"more",
				"--due",
				"clear",
				"--estimate",
				"clear",
				"--tag",
				"t",
				"--remove-tag",
				"u",
				"--unflag",
				"--parallel",
				"--project",
				"P",
				"--repeat",
				"clear",
			],
		);
		expect(readTaskEdits(opts)).toEqual({
			name: "New",
			note: undefined,
			noteAppend: "more",
			due: "clear",
			defer: undefined,
			planned: undefined,
			flag: undefined,
			unflag: true,
			estimate: "clear",
			tags: ["t"],
			removeTags: ["u"],
			project: "P",
			sequential: undefined,
			parallel: true,
			repeat: "clear",
			repeatMethod: undefined,
		});
	});
});
