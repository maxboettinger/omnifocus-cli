/**
 * Short numeric aliases for OmniFocus task IDs, shown in human-mode listings
 * so `of task complete 42` works after `of task list`. A stale alias must
 * resolve to its own task or to nothing, never to a different task.
 */

import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

/** Resolved task reference: pass `id` (when set) through existing --id plumbing. */
export interface TaskRef {
	query?: string;
	id?: string;
}

interface ShortIdCache {
	version: 1;
	counter: number;
	aliases: Record<string, number>;
}

const MAX_ENTRIES = 10_000;

export function shortIdCachePath(): string {
	const override = process.env.OF_SHORT_ID_CACHE;
	if (override) return override;
	const cacheHome = process.env.XDG_CACHE_HOME || join(homedir(), ".cache");
	return join(cacheHome, "omnifocus-cli", "short-ids.json");
}

function loadCache(): ShortIdCache {
	const empty: ShortIdCache = { version: 1, counter: 0, aliases: {} };
	try {
		const parsed = JSON.parse(readFileSync(shortIdCachePath(), "utf8"));
		if (
			typeof parsed !== "object" ||
			parsed === null ||
			parsed.version !== 1 ||
			typeof parsed.counter !== "number" ||
			typeof parsed.aliases !== "object" ||
			parsed.aliases === null
		) {
			return empty;
		}
		// A hand-edited or truncated cache must not hand out a bad alias.
		const aliases: Record<string, number> = {};
		let highest = 0;
		for (const [ofId, alias] of Object.entries(parsed.aliases)) {
			if (typeof alias !== "number" || !Number.isInteger(alias) || alias < 1) continue;
			aliases[ofId] = alias;
			if (alias > highest) highest = alias;
		}
		// A counter lagging its own aliases would re-mint a number that is
		// still in use, breaking the "never reused" invariant.
		const counter = Math.max(Math.trunc(parsed.counter), highest, 0);
		return { version: 1, counter, aliases };
	} catch {
		return empty;
	}
}

function saveCache(cache: ShortIdCache): void {
	try {
		const path = shortIdCachePath();
		mkdirSync(dirname(path), { recursive: true });
		// Write-then-rename (same directory, so rename stays atomic) so a
		// crash never leaves a half-written cache.
		const tmpPath = `${path}.${process.pid}.tmp`;
		writeFileSync(tmpPath, JSON.stringify(cache));
		renameSync(tmpPath, path);
	} catch {
		// Best-effort.
	}
}

/** Drop the oldest (lowest-numbered) aliases not in `keep` until within the cap. */
function prune(cache: ShortIdCache, keep: Set<string>): void {
	const excess = Object.keys(cache.aliases).length - MAX_ENTRIES;
	if (excess <= 0) return;
	const prunable = Object.entries(cache.aliases)
		.filter(([ofId]) => !keep.has(ofId))
		.sort(([, a], [, b]) => a - b);
	for (const [ofId] of prunable.slice(0, excess)) {
		delete cache.aliases[ofId];
	}
}

/**
 * Ensure every OmniFocus id has an alias, persist new assignments, and
 * return the id → alias map for the given ids.
 */
export function assignShortIds(ofIds: string[]): Map<string, number> {
	const cache = loadCache();

	let changed = false;
	const result = new Map<string, number>();
	for (const ofId of ofIds) {
		let alias = cache.aliases[ofId];
		if (alias === undefined) {
			cache.counter += 1;
			alias = cache.counter;
			cache.aliases[ofId] = alias;
			changed = true;
		}
		result.set(ofId, alias);
	}

	if (changed) {
		prune(cache, new Set(ofIds));
		saveCache(cache);
	}
	return result;
}

/** Look up an existing alias for an OmniFocus id without minting a new one. */
export function peekShortId(ofId: string): number | undefined {
	return loadCache().aliases[ofId];
}

/** An all-digit value with a cached alias → its OmniFocus id, else undefined. */
function aliasToOfId(value: string): string | undefined {
	if (!/^\d+$/.test(value)) return undefined;
	const alias = Number.parseInt(value, 10);
	return Object.entries(loadCache().aliases).find(([, n]) => n === alias)?.[0];
}

/** An explicit --id wins, then a cached alias; anything else stays a name query. */
export function resolveTaskRef(ref: string | undefined, explicitId?: string): TaskRef {
	if (explicitId) return { query: ref, id: explicitId };
	if (ref) {
		const ofId = aliasToOfId(ref);
		if (ofId) return { query: ref, id: ofId };
	}
	return { query: ref };
}

/** For a value the caller says is an id: no name query. An unknown number passes through. */
export function resolveTaskId(id: string): string {
	return aliasToOfId(id) ?? id;
}
