/**
 * Output formatting for OmniFocus CLI.
 *
 * Handles two modes:
 * - human: colored, tabular, designed for TTY
 * - json: raw JSON for piping/scripting
 *
 * This is the renderer layer: it knows OmniFocus entities and output
 * formats. Terminal primitives (colors, interactivity detection, progress)
 * live one level down in `./ui/` and know nothing about entities.
 */

import { BridgeError, type CLIError } from "./errors.js";
import { assignShortIds, peekShortId } from "./short-ids.js";
import type { OFFolder, OFProject, OFProjectCompact, OFTask, OutputFormat } from "./types.js";
import { bold, cyan, dim, green, red, strike, yellow } from "./ui/colors.js";
import { elapsedSuffix, printSummary } from "./ui/progress.js";

// ── Format detection ────────────────────────────────────────────────────────

export function resolveFormat(jsonFlag?: boolean): OutputFormat {
	return jsonFlag || !process.stdout.isTTY ? "json" : "human";
}

// ── JSON output ─────────────────────────────────────────────────────────────

export function outputJson(data: unknown): void {
	console.log(JSON.stringify(data, null, 2));
}

// ── Success/Error messages ──────────────────────────────────────────────────

export function outputSuccess(message: string): void {
	console.log(`${green("✓")} ${message}`);
}

/**
 * Report an error on stderr. When stderr is piped (not a TTY), emits one
 * structured JSON line — `{"ok":false,"error":...,"candidates":[...]?}`,
 * mirroring the bridge protocol — so scripts and agents never have to parse
 * decorated human text. On a terminal, renders human-readable text
 * (including "Did you mean:" candidates for BridgeErrors).
 */
export function outputError(error: string | CLIError, final = true): void {
	const message = typeof error === "string" ? error : error.message;
	const candidates = error instanceof BridgeError ? error.candidates : undefined;

	if (process.stderr.isTTY !== true) {
		const payload: Record<string, unknown> = { ok: false, error: message };
		if (candidates && candidates.length > 0) payload.candidates = candidates;
		console.error(JSON.stringify(payload));
		return;
	}

	let text = message;
	if (error instanceof BridgeError) {
		// Candidates are live tasks the user may retry by number, so mint
		// short aliases for them just as a listing would.
		const candidateIds = (candidates ?? [])
			.map((c) => (typeof c === "string" ? undefined : c.id))
			.filter((id): id is string => id != null);
		text = error.format(candidateIds.length > 0 ? assignShortIds(candidateIds) : undefined);
	}
	// An individual failure in a batch belongs to the batch's final summary.
	const suffix = final ? elapsedSuffix() : "";
	if (suffix && text.includes("\n")) {
		text += `\n${dim(`Command failed${suffix}`, process.stderr)}`;
	} else if (suffix) {
		text += dim(suffix, process.stderr);
	}
	console.error(`${red("✗", process.stderr)} ${text}`);
}

/**
 * Report a warning on stderr. Structured (`{"warning":...}`) when stderr
 * is piped, human-readable on a terminal — same contract as outputError.
 */
export function outputWarning(message: string): void {
	if (process.stderr.isTTY !== true) {
		console.error(JSON.stringify({ warning: message }));
		return;
	}
	console.error(`${yellow("!", process.stderr)} ${message}`);
}

/**
 * Warn (on stderr, so stdout stays parseable) that a list filled its limit
 * and more items may exist.
 */
export function outputLimitNotice(count: number, limit: number): void {
	if (count !== limit) return;
	outputWarning(`showing ${count} items (limit reached) — pass --limit <n> for more`);
}

/** Report the bridge's soft `warnings` (best-effort property application). */
export function outputWarnings(warnings?: string[]): void {
	for (const warning of warnings ?? []) outputWarning(`Partial apply warning: ${warning}`);
}

/**
 * Confirm an action on one entity: "✓ Deleted: Buy milk (42)". The short id
 * is looked up (never minted) so entities leaving circulation don't pollute
 * the alias cache.
 */
export function outputEntityAction(action: string, name: string, id?: string): void {
	const label = action.charAt(0).toUpperCase() + action.slice(1);
	const shortId = id != null ? peekShortId(id) : undefined;
	outputSuccess(`${label}: ${bold(name)}${shortId != null ? ` (${shortId})` : ""}`);
}

export function countLabel(count: number, noun: string): string {
	return `${count} ${noun}${count === 1 ? "" : "s"}`;
}

/** Preserve the original untimed output when the terminal UI is off. */
export function outputFooter(label: string): void {
	if (!printSummary(label)) console.log(dim(label));
}

// ── Batch results ───────────────────────────────────────────────────────────

export interface BatchItem {
	ok: boolean;
	id?: string;
	name?: string;
	error?: string;
	changes?: string[];
	warnings?: string[];
}

export interface BatchSummary {
	succeeded: number;
	failed: number;
	/** Successful items that carried warnings. */
	partial: number;
}

/** Human rendering shared by every stdin-driven batch verb. */
export function outputBatchSummary(title: string, results: readonly BatchItem[]): BatchSummary {
	const succeeded = results.filter((r) => r.ok);
	const failed = results.filter((r) => !r.ok);
	const partial = succeeded.filter((r) => (r.warnings?.length ?? 0) > 0);

	outputSuccess(`${title}: ${succeeded.length} succeeded, ${failed.length} failed`);
	if (succeeded.length > 0) {
		console.log(green(`\n✓ ${succeeded.length} succeeded:`));
		for (const r of succeeded) {
			const label = r.name ?? r.id ?? "unknown";
			console.log(`  ${label}${r.id ? ` (${r.id})` : ""}`);
			for (const change of r.changes ?? []) console.log(dim(`    • ${change}`));
			for (const warning of r.warnings ?? []) outputWarning(`  ${label}: ${warning}`);
		}
	}
	if (failed.length > 0) {
		console.log(red(`\n✗ ${failed.length} failed:`));
		for (const r of failed) console.log(`  ${r.name ?? r.id ?? "unknown"}: ${r.error}`);
	}
	if (!printSummary(`\nTotal: ${countLabel(results.length, "item")}`)) {
		console.log(dim(`\nTotal: ${results.length} items`));
	}
	return { succeeded: succeeded.length, failed: failed.length, partial: partial.length };
}

// ── Status cues ─────────────────────────────────────────────────────────────

/**
 * What an entity's rendering should signal at a glance. `active` is the
 * default view and stays undecorated — every other cue earns a glyph, so a
 * finished or waiting item is never mistaken for an actionable one.
 */
export type StatusCue = "active" | "completed" | "dropped" | "blocked" | "deferred";

/**
 * Glyphs are text-presentation characters (no emoji-width surprises) and are
 * the load-bearing part of the cue: color merely amplifies them, so the
 * signal survives NO_COLOR and non-color terminals. `finished` marks the
 * terminal states, whose names are additionally dimmed and struck through.
 */
const STATUS_CUES: Record<
	Exclude<StatusCue, "active">,
	{ glyph: string; paint: (s: string) => string; label: string; finished: boolean }
> = {
	completed: { glyph: "✓", paint: green, label: "Completed", finished: true },
	dropped: { glyph: "⊘", paint: red, label: "Dropped", finished: true },
	blocked: { glyph: "‖", paint: yellow, label: "Blocked", finished: false },
	deferred: { glyph: "→", paint: dim, label: "Deferred", finished: false },
};

/**
 * A task's cue. The task's own state wins over the state it inherits from a
 * containing project or parent task, and a terminal state wins over a merely
 * waiting one.
 */
export function taskStatusCue(task: OFTask): StatusCue {
	if (task.completed) return "completed";
	if (task.dropped) return "dropped";
	// A task inside a done/dropped project keeps its own flags false — only
	// the effective ones reveal it, which is why it would otherwise show up
	// in listings looking perfectly actionable.
	if (task.effectivelyCompleted) return "completed";
	if (task.effectivelyDropped) return "dropped";
	if (task.blocked) return "blocked";
	const defer = task.effectiveDeferDate ?? task.deferDate;
	if (defer && new Date(defer) > new Date()) return "deferred";
	return "active";
}

/** A project's cue, derived from the status string the bridge reports. */
export function projectStatusCue(status: string): StatusCue {
	switch (status.toLowerCase().replace(/[-_\s]/g, "")) {
		case "done":
		case "completed":
			return "completed";
		case "dropped":
			return "dropped";
		case "onhold":
		case "hold":
			return "blocked";
		default:
			return "active";
	}
}

/** The painted glyph for a cue, or undefined for the undecorated default. */
function statusGlyph(cue: StatusCue): string | undefined {
	if (cue === "active") return undefined;
	const { glyph, paint } = STATUS_CUES[cue];
	return paint(glyph);
}

/** Dim and strike the name of an entity that is done with — nothing else. */
function styleName(name: string, cue: StatusCue): string {
	if (cue === "active" || !STATUS_CUES[cue].finished) return name;
	return dim(strike(name));
}

// ── List skeleton ───────────────────────────────────────────────────────────

/** JSON branch, empty text, one line per item and the count footer of every list. */
function outputList<T>(
	items: readonly T[],
	format: OutputFormat,
	noun: string,
	render: (item: T) => string,
): void {
	if (format === "json") {
		outputJson(items);
		return;
	}
	if (items.length === 0) {
		outputFooter(`No ${noun}s found.`);
		return;
	}
	for (const item of items) console.log(render(item));
	outputFooter(`\n${countLabel(items.length, noun)}`);
}

/** A dimmed "Label:" followed by its value, as every detail view prints it. */
function field(label: string, value: string | number): string {
	return `${dim(`${label}:`)} ${value}`;
}

// ── Task formatting ─────────────────────────────────────────────────────────

/** Optional short-ID decoration for human-mode task rendering. */
export interface ShortIdDisplay {
	shortId?: number;
	/** Pad width so ids in one listing right-align; defaults to the id's own width. */
	shortIdWidth?: number;
}

export function formatTaskLine(task: OFTask, display: ShortIdDisplay = {}): string {
	const parts: string[] = [];

	if (display.shortId != null) parts.push(formatShortId(display.shortId, display.shortIdWidth));

	// Status cue — absent for active tasks, so the default view is unchanged
	const cue = taskStatusCue(task);
	const glyph = statusGlyph(cue);
	if (glyph) parts.push(glyph);
	if (task.flagged) parts.push("⚑");
	parts.push(styleName(task.name, cue));
	if (task.project && task.project !== "Inbox") {
		parts.push(dim(task.project));
	}

	if (task.tags.length > 0) {
		parts.push(cyan(`[${task.tags.join(", ")}]`));
	}

	if (task.dueDate) {
		const dueStr = formatDateShort(task.dueDate);
		const isOverdue = new Date(task.dueDate) < new Date();
		parts.push(isOverdue ? red(`due:${dueStr}`) : yellow(`due:${dueStr}`));
	}

	if (task.estimatedMinutes) {
		parts.push(dim(`${task.estimatedMinutes}min`));
	}

	return parts.join(" ");
}

export function formatTaskDetail(task: OFTask, display: ShortIdDisplay = {}): string {
	const lines: string[] = [];

	const cue = taskStatusCue(task);
	lines.push(bold(styleName(task.name, cue)));
	const header = taskStatusHeader(task, cue);
	if (header) lines.push(header);
	if (display.shortId != null) {
		lines.push(`${dim("ID:")} ${display.shortId} ${dim(`(${task.id})`)}`);
	} else {
		lines.push(field("ID", task.id));
	}
	lines.push(field("Project", task.project));

	if (task.note) lines.push(field("Note", task.note));
	if (task.dueDate) lines.push(field("Due", formatDateLong(task.dueDate)));
	if (task.deferDate) lines.push(field("Defer", formatDateLong(task.deferDate)));
	if (task.plannedDate) lines.push(field("Planned", formatDateLong(task.plannedDate)));
	if (task.flagged) lines.push(field("Flagged", yellow("yes")));
	if (task.estimatedMinutes) lines.push(`${dim("Estimate:")} ${task.estimatedMinutes} min`);
	if (task.tags.length > 0) lines.push(field("Tags", task.tags.join(", ")));
	if (Array.isArray(task.notifications)) {
		lines.push(field("Notifications", task.notifications.length));
		for (const notification of task.notifications) {
			const parts: string[] = [];
			parts.push(notification.kind);
			if (notification.absoluteFireDate) {
				parts.push(`at ${formatDateLong(notification.absoluteFireDate)}`);
			}
			if (notification.relativeFireOffsetSeconds != null) {
				parts.push(`offset ${formatDurationSeconds(notification.relativeFireOffsetSeconds)}`);
			}
			if (notification.repeatIntervalSeconds != null) {
				parts.push(`repeat ${formatDurationSeconds(notification.repeatIntervalSeconds)}`);
			}
			lines.push(`  - ${notification.id}: ${parts.join(", ")}`);
		}
	}
	if (task.repetitionRule)
		lines.push(`${dim("Repeat:")} ${task.repetitionRule.rule} (${task.repetitionRule.method})`);
	if (task.sequential) lines.push(`${dim("Sequential:")} yes`);
	if (task.parentTask) lines.push(field("Parent", task.parentTask.name));
	if (task.childCount > 0) lines.push(field("Children", task.childCount));
	if (task.creationDate) lines.push(field("Created", formatDateLong(task.creationDate)));

	return lines.join("\n");
}

/**
 * The status line under a task's name in the detail view: "✓ Completed
 * 2026-03-01", "⊘ Dropped (inherited)". Nothing for an active task.
 */
function taskStatusHeader(task: OFTask, cue: StatusCue): string | undefined {
	if (cue === "active") return undefined;
	const { glyph, paint, label } = STATUS_CUES[cue];
	const parts = [paint(`${glyph} ${label}`)];
	if (cue === "completed" && task.completionDate) parts.push(formatDateShort(task.completionDate));
	if (cue === "deferred") {
		const defer = task.effectiveDeferDate ?? task.deferDate;
		if (defer) parts.push(`until ${formatDateShort(defer)}`);
	}
	// Inherited from a done/dropped container rather than set on the task.
	const inherited =
		cue === "completed" ? !task.completed : cue === "dropped" ? !task.dropped : false;
	if (inherited) parts.push("(inherited)");
	return parts.join(" ");
}

export function outputTaskList(tasks: OFTask[], format: OutputFormat): void {
	let aliases = new Map<string, number>();
	let width = 0;
	if (format !== "json" && tasks.length > 0) {
		aliases = assignShortIds(tasks.map((t) => t.id));
		width = shortIdColumnWidth(aliases);
	}
	outputList(tasks, format, "task", (task) =>
		formatTaskLine(task, { shortId: aliases.get(task.id), shortIdWidth: width }),
	);
}

/** The dimmed alias, padded to `width` (default: its own length), plus one trailing space. */
export function formatShortId(shortId: number, width = String(shortId).length): string {
	return `${dim(String(shortId).padStart(width))} `;
}

/** Rounded percentage; 0 when `total` is 0. */
export function percent(part: number, total: number): number {
	return total > 0 ? Math.round((part / total) * 100) : 0;
}

/** Column width that right-aligns every alias in one listing. */
export function shortIdColumnWidth(aliases: ReadonlyMap<string, number>): number {
	let width = 0;
	for (const alias of aliases.values()) {
		width = Math.max(width, String(alias).length);
	}
	return width;
}

export function outputTaskDetail(task: OFTask, format: OutputFormat): void {
	if (format === "json") {
		outputJson(task);
		return;
	}
	const shortId = assignShortIds([task.id]).get(task.id);
	console.log(formatTaskDetail(task, { shortId }));
}

// ── Project formatting ──────────────────────────────────────────────────────

export function formatProjectLine(project: OFProjectCompact | OFProject): string {
	const parts: string[] = [];
	const cue = projectStatusCue(project.status);
	const glyph = statusGlyph(cue);
	if (glyph) parts.push(glyph);
	parts.push(styleName(project.name, cue));
	parts.push(dim(`[${project.status}]`));
	parts.push(dim(`${project.taskCount} tasks`));
	if ("parentFolder" in project && project.parentFolder) {
		parts.push(dim(`in ${project.parentFolder}`));
	}
	return parts.join(" ");
}

export function formatProjectDetail(project: OFProject): string {
	const lines: string[] = [];

	const cue = projectStatusCue(project.status);
	const glyph = statusGlyph(cue);
	lines.push(`${glyph ? `${glyph} ` : ""}${bold(styleName(project.name, cue))}`);
	lines.push(field("ID", project.id));
	lines.push(field("Status", project.status));
	if (project.note) lines.push(field("Note", project.note));
	if (project.parentFolder) lines.push(field("Folder", project.parentFolder));
	if (project.dueDate) lines.push(field("Due", formatDateLong(project.dueDate)));
	if (project.deferDate) lines.push(field("Defer", formatDateLong(project.deferDate)));
	if (project.flagged) lines.push(field("Flagged", yellow("yes")));
	if (project.sequential) lines.push(`${dim("Sequential:")} yes`);
	if (project.tags.length > 0) lines.push(field("Tags", project.tags.join(", ")));

	const remaining = project.taskCount - project.completedTaskCount;
	const pct = percent(project.completedTaskCount, project.taskCount);
	lines.push(`${dim("Tasks:")} ${remaining} remaining / ${project.taskCount} total (${pct}% done)`);

	if (project.creationDate) lines.push(field("Created", formatDateLong(project.creationDate)));

	return lines.join("\n");
}

export function outputProjectList(
	projects: (string | OFProjectCompact | OFProject)[],
	format: OutputFormat,
): void {
	outputList(projects, format, "project", (p) =>
		typeof p === "string" ? p : formatProjectLine(p),
	);
}

// ── Tag formatting ──────────────────────────────────────────────────────────

export function outputTagList(
	tags: (string | { name: string; taskCount?: number })[],
	format: OutputFormat,
): void {
	outputList(tags, format, "tag", (t) =>
		typeof t === "string"
			? t
			: `${t.name}${t.taskCount != null ? dim(` (${t.taskCount} tasks)`) : ""}`,
	);
}

// ── Folder formatting ───────────────────────────────────────────────────────

export function outputFolderList(folders: (string | OFFolder)[], format: OutputFormat): void {
	outputList(folders, format, "folder", (f) =>
		typeof f === "string"
			? f
			: `${f.name}${f.parentFolder ? dim(` in ${f.parentFolder}`) : ""}${f.projectCount != null ? dim(` (${f.projectCount} projects)`) : ""}`,
	);
}

// ── Changes list ────────────────────────────────────────────────────────────

export function outputChanges(entity: string, name: string, changes: string[]): void {
	outputSuccess(`Updated ${entity}: ${bold(name)}`);
	for (const change of changes) {
		console.log(`  ${dim("•")} ${change}`);
	}
}

export type DateField = "due" | "defer" | "planned";

/** Display order for a task's dates: how work flows — planned, then defer, then due. */
const DATE_FIELDS: ReadonlyArray<{
	field: DateField;
	label: string;
	prop: "plannedDate" | "deferDate" | "dueDate";
}> = [
	{ field: "planned", label: "Planned", prop: "plannedDate" },
	{ field: "defer", label: "Defer", prop: "deferDate" },
	{ field: "due", label: "Due", prop: "dueDate" },
];

/**
 * Confirmation for a reschedule: the task's name (with its short id when one
 * exists) followed by every date the task now carries, read back from
 * OmniFocus — so what is printed is what the app holds. Fields touched by
 * the command are highlighted (● green); the rest are listed dimmed for
 * context. A touched field that was cleared is still listed, as "cleared";
 * an untouched, unset field is omitted.
 */
export function outputMoved(task: OFTask, touched: readonly DateField[]): void {
	const shortId = peekShortId(task.id);
	outputSuccess(`Moved: ${bold(task.name)}${shortId != null ? ` (${shortId})` : ""}`);
	for (const { field, label, prop } of DATE_FIELDS) {
		const value = task[prop];
		const isTouched = touched.includes(field);
		if (!value && !isTouched) continue;
		const text = `${label}: ${value ? formatDateLong(value) : "cleared"}`;
		console.log(isTouched ? `  ${green("●")} ${green(text)}` : `  ${dim("•")} ${dim(text)}`);
	}
}

// ── Date helpers ────────────────────────────────────────────────────────────

export function formatDateShort(iso: string): string {
	const d = new Date(iso);
	return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function formatDateLong(iso: string): string {
	const d = new Date(iso);
	// undefined = the user's own locale
	return d.toLocaleDateString(undefined, {
		weekday: "short",
		year: "numeric",
		month: "short",
		day: "numeric",
		hour: "2-digit",
		minute: "2-digit",
	});
}

function formatDurationSeconds(totalSeconds: number): string {
	const sign = totalSeconds < 0 ? "-" : totalSeconds > 0 ? "+" : "";
	let remaining = Math.abs(totalSeconds);
	const hours = Math.floor(remaining / 3600);
	remaining -= hours * 3600;
	const minutes = Math.floor(remaining / 60);
	remaining -= minutes * 60;
	const seconds = remaining;
	const parts: string[] = [];
	if (hours > 0) parts.push(`${hours}h`);
	if (minutes > 0) parts.push(`${minutes}m`);
	if (seconds > 0 || parts.length === 0) parts.push(`${seconds}s`);
	return `${sign}${parts.join("")}`;
}
