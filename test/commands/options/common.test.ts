import { describe, expect, test } from "bun:test";
import { requireConfirm } from "../../../src/commands/options/common.js";
import { ConfirmationRequiredError } from "../../../src/core/errors.js";

describe("requireConfirm", () => {
	test("throws ConfirmationRequiredError naming the action when --confirm is absent", () => {
		expect(() => requireConfirm({}, "task delete")).toThrow(ConfirmationRequiredError);
		expect(() => requireConfirm({}, "task delete")).toThrow(
			"task delete requires --confirm flag for safety",
		);
	});
});
