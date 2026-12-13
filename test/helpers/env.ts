/**
 * Shared helpers for tests that depend on environment variables or a
 * stream's TTY state. Every helper restores the original state, so tests
 * cannot leak configuration into each other.
 */

import { afterEach, beforeEach } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** Run `fn`, then `restore`; if `fn` returns a promise, once it settles. */
function runThenRestore<T>(fn: () => T, restore: () => void): T {
	let result: T;
	try {
		result = fn();
	} catch (error) {
		restore();
		throw error;
	}
	if (result instanceof Promise) {
		return result.finally(restore) as T;
	}
	restore();
	return result;
}

function setEnv(env: Record<string, string | undefined>): void {
	for (const [key, value] of Object.entries(env)) {
		if (value === undefined) Reflect.deleteProperty(process.env, key);
		else process.env[key] = value;
	}
}

/** Run `fn` with the given env vars set (`undefined` = unset), then restore. */
export function withEnv<T>(env: Record<string, string | undefined>, fn: () => T): T {
	const saved = Object.fromEntries(Object.keys(env).map((key) => [key, process.env[key]]));
	setEnv(env);
	return runThenRestore(fn, () => setEnv(saved));
}

/** Run `fn` with `stream.isTTY` forced to a value, then restore. */
export function withStreamTTY<T>(
	stream: NodeJS.WriteStream,
	isTTY: boolean | undefined,
	fn: () => T,
): T {
	const original = Object.getOwnPropertyDescriptor(stream, "isTTY");
	Object.defineProperty(stream, "isTTY", { value: isTTY, configurable: true });
	return runThenRestore(fn, () => {
		if (original) Object.defineProperty(stream, "isTTY", original);
		else Reflect.deleteProperty(stream, "isTTY");
	});
}

/** Run `fn` as in a colorless terminal: `NO_COLOR=1` and stdout a TTY. */
export function asTerminal<T>(fn: () => T): T {
	return withEnv({ NO_COLOR: "1" }, () => withStreamTTY(process.stdout, true, fn));
}

/** Give every test in the enclosing file or `describe` its own empty short-id cache. */
export function useTempShortIdCache(): void {
	let dir: string;
	let saved: string | undefined;
	beforeEach(() => {
		saved = process.env.OF_SHORT_ID_CACHE;
		dir = mkdtempSync(join(tmpdir(), "of-short-ids-"));
		setEnv({ OF_SHORT_ID_CACHE: join(dir, "short-ids.json") });
	});
	afterEach(() => {
		setEnv({ OF_SHORT_ID_CACHE: saved });
		rmSync(dir, { recursive: true, force: true });
	});
}

/** Replace `process.stdin` (a Readable, or `{ isTTY: true }`) for the duration of `fn`. */
export async function withStdin<T>(value: unknown, fn: () => T | Promise<T>): Promise<T> {
	const original = process.stdin;
	Object.defineProperty(process, "stdin", { value, configurable: true });
	try {
		return await fn();
	} finally {
		Object.defineProperty(process, "stdin", { value: original, configurable: true });
	}
}
