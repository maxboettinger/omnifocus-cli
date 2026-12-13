import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import {
	assignShortIds,
	peekShortId,
	resolveTaskId,
	resolveTaskRef,
	shortIdCachePath,
} from "../../src/core/short-ids.js";
import { asTerminal, useTempShortIdCache, withEnv } from "../helpers/env.js";

useTempShortIdCache();

/** A full cache: aliases 1 to 10,000 for `old-1` to `old-10000`. */
function seedFullCache(): void {
	const aliases = Object.fromEntries(
		Array.from({ length: 10_000 }, (_, i) => [`old-${i + 1}`, i + 1]),
	);
	writeFileSync(shortIdCachePath(), JSON.stringify({ version: 1, counter: 10000, aliases }));
}

// ── assignShortIds ──────────────────────────────────────────────────────────

describe("assignShortIds", () => {
	test("assigns sequential aliases starting at 1", () => {
		const aliases = assignShortIds(["ofIdAAAAAAA", "ofIdBBBBBBB"]);
		expect(aliases.get("ofIdAAAAAAA")).toBe(1);
		expect(aliases.get("ofIdBBBBBBB")).toBe(2);
	});

	test("a task keeps its alias across calls", () => {
		const first = assignShortIds(["ofIdAAAAAAA"]);
		const second = assignShortIds(["ofIdBBBBBBB", "ofIdAAAAAAA"]);
		expect(second.get("ofIdAAAAAAA")).toBe(first.get("ofIdAAAAAAA"));
		expect(second.get("ofIdBBBBBBB")).toBe(2);
	});

	test("persists assignments to the cache file", () => {
		assignShortIds(["ofIdAAAAAAA"]);
		expect(existsSync(shortIdCachePath())).toBe(true);
		const stored = JSON.parse(readFileSync(shortIdCachePath(), "utf8"));
		expect(stored.aliases.ofIdAAAAAAA).toBe(1);
	});

	test("creates missing parent directories", () => {
		const cacheFile = join(dirname(shortIdCachePath()), "nested", "deeper", "short-ids.json");
		withEnv({ OF_SHORT_ID_CACHE: cacheFile }, () => {
			const aliases = assignShortIds(["ofIdAAAAAAA"]);
			expect(aliases.get("ofIdAAAAAAA")).toBe(1);
			expect(existsSync(cacheFile)).toBe(true);
		});
	});

	test("recovers from a corrupt cache file without throwing", () => {
		writeFileSync(shortIdCachePath(), "not json{{{");
		const aliases = assignShortIds(["ofIdAAAAAAA"]);
		expect(aliases.get("ofIdAAAAAAA")).toBe(1);
	});

	test("never re-mints an in-use number when the stored counter lags the aliases", () => {
		writeFileSync(
			shortIdCachePath(),
			JSON.stringify({ version: 1, counter: 1, aliases: { "old-a": 1, "old-b": 5 } }),
		);
		const aliases = assignShortIds(["new-c"]);
		expect(aliases.get("new-c")).toBe(6);
	});

	test("drops non-integer alias entries from a tampered cache", () => {
		writeFileSync(
			shortIdCachePath(),
			JSON.stringify({ version: 1, counter: 3, aliases: { "old-a": 1, bad: "nope" } }),
		);
		expect(peekShortId("bad")).toBeUndefined();
		expect(peekShortId("old-a")).toBe(1);
	});

	test("still returns aliases when the cache file is unwritable", () => {
		// A directory at the cache path makes both read and write fail.
		mkdirSync(shortIdCachePath());
		const aliases = assignShortIds(["ofIdAAAAAAA"]);
		expect(aliases.get("ofIdAAAAAAA")).toBe(1);
	});

	test("prunes oldest entries beyond the cap without reusing numbers", () => {
		seedFullCache();
		const aliases = assignShortIds(["new-a", "new-b"]);
		// Counter keeps growing: pruned slots are never handed to other tasks.
		expect(aliases.get("new-a")).toBe(10001);
		expect(aliases.get("new-b")).toBe(10002);
		// Oldest entries were dropped to stay within the cap.
		expect(resolveTaskId("1")).toBe("1");
		expect(resolveTaskId("2")).toBe("2");
		expect(resolveTaskId("3")).toBe("old-3");
		expect(resolveTaskId("10002")).toBe("new-b");
	});

	test("keeps currently listed tasks even when pruning", () => {
		seedFullCache();
		const aliases = assignShortIds(["old-1", "new-a"]);
		expect(aliases.get("old-1")).toBe(1);
		expect(resolveTaskId("1")).toBe("old-1");
		expect(resolveTaskId("2")).toBe("2");
		expect(resolveTaskId("10001")).toBe("new-a");
	});
});

// ── peekShortId ─────────────────────────────────────────────────────────────

describe("peekShortId", () => {
	test("returns an existing alias without minting a new one", () => {
		assignShortIds(["ofIdAAAAAAA"]);
		expect(peekShortId("ofIdAAAAAAA")).toBe(1);
	});

	test("returns undefined for an unknown id and leaves the cache untouched", () => {
		assignShortIds(["ofIdAAAAAAA"]);
		expect(peekShortId("ofIdBBBBBBB")).toBeUndefined();
		// Nothing was minted for the unknown id.
		expect(assignShortIds(["ofIdCCCCCCC"]).get("ofIdCCCCCCC")).toBe(2);
	});
});

// ── resolveTaskRef ──────────────────────────────────────────────────────────

describe("resolveTaskRef", () => {
	test("maps an all-digit ref with a known alias to the OmniFocus id", () => {
		assignShortIds(["ofIdAAAAAAA"]);
		expect(resolveTaskRef("1")).toEqual({
			query: "1",
			id: "ofIdAAAAAAA",
		});
	});

	test("leaves an all-digit ref with no cached alias as a query", () => {
		expect(resolveTaskRef("42")).toEqual({ query: "42" });
	});

	test("leaves a non-numeric ref as a query", () => {
		assignShortIds(["ofIdAAAAAAA"]);
		expect(resolveTaskRef("Buy milk")).toEqual({ query: "Buy milk" });
	});

	test("an explicit --id always wins over alias lookup", () => {
		assignShortIds(["ofIdAAAAAAA"]);
		expect(resolveTaskRef("1", "explicit-id")).toEqual({
			query: "1",
			id: "explicit-id",
		});
	});

	test("handles an undefined ref (query omitted, --id only)", () => {
		expect(resolveTaskRef(undefined, "explicit-id")).toEqual({
			query: undefined,
			id: "explicit-id",
		});
	});
});

// ── resolveTaskId ───────────────────────────────────────────────────────────

describe("resolveTaskId", () => {
	test("maps an all-digit id with a known alias to the OmniFocus id", () => {
		assignShortIds(["ofIdAAAAAAA"]);
		expect(resolveTaskId("1")).toBe("ofIdAAAAAAA");
	});

	test("passes an all-digit id with no cached alias through unchanged", () => {
		expect(resolveTaskId("42")).toBe("42");
	});

	test("passes a raw OmniFocus id through unchanged", () => {
		assignShortIds(["ofIdAAAAAAA"]);
		expect(resolveTaskId("eQxJnR5YSeK")).toBe("eQxJnR5YSeK");
	});

	test("never mints an alias for the id it is given", () => {
		resolveTaskId("ofIdAAAAAAA");
		expect(peekShortId("ofIdAAAAAAA")).toBeUndefined();
	});
});

// ── Test helpers ────────────────────────────────────────────────────────────

describe("env helpers", () => {
	const state = () => [process.env.NO_COLOR, process.stdout.isTTY];

	test("asTerminal sets NO_COLOR and a stdout TTY", () => {
		expect(asTerminal(state)).toEqual(["1", true]);
	});

	test("restore after a throw and after a rejected promise", async () => {
		const before = state();
		expect(() =>
			asTerminal(() => {
				throw new Error("boom");
			}),
		).toThrow("boom");
		expect(state()).toEqual(before);
		await expect(asTerminal(() => Promise.reject(new Error("late")))).rejects.toThrow("late");
		expect(state()).toEqual(before);
	});
});
