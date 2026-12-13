#!/usr/bin/env osascript -l JavaScript
// bridge.js — Unified JXA bridge for OmniFocus CLI
//
// Single entry point for ALL OmniFocus operations.
// Receives a JSON command as the first argument, returns JSON result.
//
// Protocol:
//   Input:  { "op": "task.create", "params": { "name": "Buy groceries", ... } }
//   Output: { "ok": true, "data": { ... } } | { "ok": false, "error": "..." }

// ── Helpers ─────────────────────────────────────────────────────────────────

function ok(data) { return JSON.stringify({ ok: true, data: data }); }
function fail(message, extra) {
    var r = { ok: false, error: message };
    if (extra) { for (var k in extra) { if (extra.hasOwnProperty(k)) r[k] = extra[k]; } }
    return JSON.stringify(r);
}

function failFrom(r) { return fail(r.error, r.candidates ? { candidates: r.candidates } : {}); }

function safe(fn, fallback) { try { return fn(); } catch(e) { return fallback; } }

function iso(date) { return date ? date.toISOString() : null; }

/** How many of the batch-read `flags` are `value` (true or false). */
function countOf(flags, value) {
    var n = 0;
    for (var i = 0; i < flags.length; i++) { if (!!flags[i] === value) n++; }
    return n;
}

function parseDate(str) { // `str` has already matched ISO_DATE_RE
    var m = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}))?$/.exec(str);
    return new Date(+m[1], m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0));
}

// ── Smart date resolution ───────────────────────────────────────────────────
//
// Exact ISO forms (YYYY-MM-DD, YYYY-MM-DDTHH:mm) are parsed locally by
// parseDate so scripts keep byte-identical behavior. Anything else is handed
// to OmniFocus's own date parser (the one behind the app's date fields) via
// Omni Automation, so "tomorrow", "fri 5pm", "2d", "10.9." all work. When
// that parser yields midnight and the input carried no explicit time, the
// app's default time for the field (Preferences → Dates & Times) is applied,
// matching what typing the same text into OmniFocus would do.

var ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2})?$/;
var EXPLICIT_TIME_RE = /\d{1,2}:\d{2}|\b\d{1,2}\s*(am|pm)\b|\bnoon\b|\bmidnight\b|\bmidday\b/i;
var DEFAULT_TIME_KEYS = { due: "DefaultDueTime", defer: "DefaultStartTime", planned: "DefaultPlannedTime" };

function pad2(n) { return (n < 10 ? "0" : "") + n; }

/** Local wall-clock ISO string (no zone) — what the user sees in OmniFocus. */
function formatLocalIso(date) {
    return date.getFullYear() + "-" + pad2(date.getMonth() + 1) + "-" + pad2(date.getDate()) +
        "T" + pad2(date.getHours()) + ":" + pad2(date.getMinutes());
}

/** Ask OmniFocus to parse `input`; returns { date: Date|null, defaults: {due, defer, planned} }. */
function omniParseDate(of, input) {
    var result = runOmniAutomation(of, { input: input }, [
        "var out = { date: null, defaults: {} };",
        "var f = Formatter.Date.withStyle(Formatter.Date.Style.Short, Formatter.Date.Style.Short);",
        "var d = f.dateFromString(payload.input);",
        "if (d) out.date = d.toISOString();",
        "try {",
        "  out.defaults.due = settings.objectForKey('DefaultDueTime');",
        "  out.defaults.defer = settings.objectForKey('DefaultStartTime');",
        "  out.defaults.planned = settings.objectForKey('DefaultPlannedTime');",
        "} catch(e) {}",
        "return { ok: true, data: out };"
    ].join("\n"));
    if (!result.ok) throw new Error("Could not parse date \"" + input + "\": " + result.error);
    var data = result.data || {};
    var date = null;
    if (data.date) {
        date = new Date(data.date);
        if (isNaN(date.getTime())) date = null;
    }
    return { date: date, defaults: data.defaults || {} };
}

/** Apply an "HH:mm[:ss]" preference value to a Date's local time-of-day. */
function applyDefaultTime(date, pref) {
    if (typeof pref !== "string") return date;
    var m = /^(\d{1,2}):(\d{2})/.exec(pref);
    if (!m) return date;
    var d = new Date(date.getTime());
    d.setHours(Number(m[1]), Number(m[2]), 0, 0);
    return d;
}

/**
 * Turn user input into a Date for the given field ("due" | "defer" | "planned").
 * Throws with a user-facing message when the input cannot be understood.
 */
function resolveDate(of, input, field) {
    var str = String(input).trim();
    if (ISO_DATE_RE.test(str)) return parseDate(str);
    var parsed = omniParseDate(of, str);
    if (!parsed.date) {
        throw new Error("Could not understand date \"" + str + "\". Try e.g. 2026-09-10, 2026-09-10T14:30, tomorrow, fri 5pm, 2d, next week.");
    }
    var date = parsed.date;
    var isMidnight = date.getHours() === 0 && date.getMinutes() === 0;
    if (isMidnight && !EXPLICIT_TIME_RE.test(str)) {
        date = applyDefaultTime(date, parsed.defaults[field]);
    }
    return date;
}

/**
 * Set a date property and verify OmniFocus actually stored it. A silent
 * refusal (e.g. an unsupported property, a read-only task) must surface as
 * an error rather than a success message.
 */
function setDateProp(task, prop, label, date) {
    task[prop] = date;
    var stored = null;
    try { stored = task[prop](); } catch(e) {}
    if (!stored || !(stored instanceof Date) || Math.abs(stored.getTime() - date.getTime()) > 59999) {
        throw new Error("OmniFocus did not store the " + label + " " + formatLocalIso(date) +
            " (task still reports " + (stored instanceof Date ? formatLocalIso(stored) : "none") + ")");
    }
}

function normalizeRepeatMethod(method) {
    if (!method) return "due date";
    var m = method.toLowerCase().replace(/[-_]/g, " ").trim();
    if (m === "due date" || m === "due" || m === "fixed") return "due date";
    if (m === "completion" || m === "completion date" || m === "due after completion") return "due after completion";
    return method;
}

function normalizeProjectStatus(status) {
    var s = status.toLowerCase().replace(/[-_\s]/g, "");
    if (s === "active") return "active status";
    if (s === "done" || s === "completed") return "done status";
    if (s === "onhold" || s === "hold") return "on hold status";
    if (s === "dropped") return "dropped status";
    throw new Error("Invalid status: \"" + status + "\". Must be active, done, onhold, or dropped.");
}

// ── Entity lookup ───────────────────────────────────────────────────────────

/** First element of `spec` whose name passes `test`, from one batch name read. */
function firstNamed(spec, test) {
    var items = spec(), names = spec.name();
    for (var i = 0; i < items.length; i++) { if (test(names[i])) return items[i]; }
    return null;
}

function findTag(doc, name) {
    return firstNamed(doc.flattenedTags, function(n) { return n === name; });
}

// Exact name, then case-insensitive substring; more than one hit is an error.
// The hit comes back under the key `kind`: { tag } or { project }.
function matchByName(spec, name, kind) {
    var items = spec(), names = spec.name(), hit = {};
    for (var e = 0; e < items.length; e++) { if (names[e] === name) { hit[kind] = items[e]; return hit; } }
    var lower = name.toLowerCase(), matches = [], matchNames = [];
    for (var i = 0; i < items.length; i++) {
        if (names[i].toLowerCase().indexOf(lower) !== -1) { matches.push(items[i]); matchNames.push(names[i]); }
    }
    if (matches.length === 1) { hit[kind] = matches[0]; return hit; }
    if (matches.length > 1) return { error: "Ambiguous: " + matches.length + " " + kind + "s match \"" + name + "\"", candidates: matchNames.slice(0, 10) };
    return { error: kind.charAt(0).toUpperCase() + kind.slice(1) + " not found: \"" + name + "\"" };
}

function findExistingTag(doc, name) { return matchByName(doc.flattenedTags, name, "tag"); }

function findExistingProject(doc, name) { return matchByName(doc.flattenedProjects, name, "project"); }

/** The project `p.id` or `p.query` names: { project } or { error, candidates }. */
function findProject(doc, p) {
    if (!p.id) return findExistingProject(doc, p.query);
    var projects = doc.flattenedProjects();
    for (var i = 0; i < projects.length; i++) { if (projects[i].id() === p.id) return { project: projects[i] }; }
    return { error: "Project not found with ID: " + p.id };
}

/** First folder whose name contains `name`, ignoring case. */
function findFolderLike(doc, name) {
    var lower = name.toLowerCase();
    return firstNamed(doc.flattenedFolders, function(n) { return n.toLowerCase().indexOf(lower) !== -1; });
}

function findProjectExact(doc, name) {
    if (!name) return null;
    var target = name.toLowerCase();
    return firstNamed(doc.flattenedProjects, function(n) { return n.toLowerCase() === target; });
}

function findTaskById(doc, id) {
    try { var t = doc.flattenedTasks.byId(id); if (t && t.name()) return t; } catch(e) {}
    return null;
}

function findTaskByQuery(doc, query, opts) {
    opts = opts || {};
    var searchCompleted = opts.searchCompleted || false;
    var byId = findTaskById(doc, query);
    if (byId) return { task: byId };
    var tiers = [{ name: query, verb: "match" }, { name: { _contains: query }, verb: "contain" }];
    for (var t = 0; t < tiers.length; t++) {
        try {
            var hits = doc.flattenedTasks.whose({ name: tiers[t].name })(), filtered = [];
            for (var i = 0; i < hits.length; i++) {
                if (!!hits[i].completed() === !!searchCompleted) filtered.push(hits[i]);
            }
            if (filtered.length === 1) return { task: filtered[0] };
            if (filtered.length > 1) return { error: "Ambiguous: " + filtered.length + " tasks " + tiers[t].verb + " \"" + query + "\"", candidates: fmtCandidates(filtered) };
        } catch(e) {}
    }
    return { error: "Task not found: \"" + query + "\"" };
}

function projectNameOf(task) {
    return safe(function() { var p = task.containingProject(); return p ? p.name() : null; }, null);
}

function fmtCandidates(tasks) {
    return tasks.slice(0, 5).map(function(t) {
        return { id: t.id(), name: t.name(), project: projectNameOf(t) || "Inbox" };
    });
}

// ── Formatting ──────────────────────────────────────────────────────────────

// Task objects are formatted inside OmniFocus (Omni Automation): one
// evaluateJavascript call for N tasks instead of about 35 Apple Events per
// task. Callers select ids with JXA batch reads and pass only the ids.
// Three fields keep their JXA values. `note` and `blocked` come from JXA
// reads the caller passes in: the in-app note text differs from the JXA one
// for some notes, and the in-app task status reports an overdue task as
// overdue, not blocked. `repetitionRule` was always null, because JXA
// returns the rule as a record without the methods formatTask called.
// Apple Event dates carry whole seconds, so in-app dates drop their
// milliseconds.
var FORMAT_TASKS_SCRIPT = [
    "function iso(d) { return d ? new Date(Math.floor(d.getTime() / 1000) * 1000).toISOString() : null; }",
    "function fmt(t) {",
    "  if (!t) return null;",
    "  var proj = t.containingProject, par = t.parent;",
    "  return {",
    "    name: t.name, id: t.id.primaryKey, note: '',",
    "    dueDate: iso(t.dueDate), deferDate: iso(t.deferDate), plannedDate: iso(t.plannedDate),",
    "    effectiveDueDate: iso(t.effectiveDueDate), effectiveDeferDate: iso(t.effectiveDeferDate),",
    "    effectivePlannedDate: iso(t.effectivePlannedDate),",
    "    flagged: t.flagged, effectiveFlagged: t.effectiveFlagged === undefined ? t.flagged : t.effectiveFlagged,",
    "    estimatedMinutes: t.estimatedMinutes || null,",
    "    completed: t.completed, dropped: t.dropDate != null,",
    "    effectivelyCompleted: t.effectiveCompletedDate != null, effectivelyDropped: t.effectiveDropDate != null,",
    "    completionDate: iso(t.completionDate), creationDate: iso(t.added), modificationDate: iso(t.modified),",
    "    sequential: !!t.sequential, inInbox: !!t.inInbox, blocked: false,",
    "    project: proj ? proj.name : null, parentTask: par ? { id: par.id.primaryKey, name: par.name } : null,",
    "    tags: t.tags.map(function(g) { return g.name; }),",
    "    repetitionRule: null, childCount: t.children.length",
    "  };",
    "}",
    "return { ok: true, data: payload.formatTaskIds.map(function(id) { return fmt(Task.byIdentifier(id)); }) };"
].join("\n");

/**
 * Format the tasks with these ids, in order; one object per id. `jxa` holds
 * each task's JXA-read `{ note, blocked }`, parallel to `ids`. A task without
 * a project reports "Inbox".
 */
function formatTasks(of, ids, jxa) {
    if (ids.length === 0) return [];
    var result = runOmniAutomation(of, { formatTaskIds: ids }, FORMAT_TASKS_SCRIPT);
    if (!result.ok) throw new Error("Could not read tasks: " + result.error);
    for (var i = 0; i < result.data.length; i++) {
        var t = result.data[i], j = jxa[i] || {};
        if (!t) continue;
        if (t.project === null) t.project = "Inbox";
        t.note = j.note || "";
        t.blocked = !!j.blocked;
    }
    return result.data;
}

/** The JXA-read fields of one task reference. */
function readJxaFields(task) {
    return {
        note: safe(function() { return task.note(); }, ""),
        blocked: safe(function() { return task.blocked(); }, false)
    };
}

/**
 * The JXA-read fields of the elements at `idx` in `specifier`, from one batch
 * read each. `notes` and `blocked` reuse batches the caller already holds.
 */
function pickJxaFields(specifier, idx, notes, blocked) {
    if (idx.length === 0) return [];
    if (!notes) notes = safe(function() { return specifier.note(); }, []);
    if (!blocked) blocked = safe(function() { return specifier.blocked(); }, []);
    var out = [];
    for (var i = 0; i < idx.length; i++) out.push({ note: notes[idx[i]], blocked: blocked[idx[i]] });
    return out;
}

/** Format one JXA task reference. */
function formatTaskRef(of, task) { return formatTasks(of, [task.id()], [readJxaFields(task)])[0]; }

/** Set `task` on every ok result from its JXA ref in `refs` with one formatTasks call. */
function fillFormattedTasks(of, results, refs) {
    var ids = [], jxa = [], at = [];
    for (var i = 0; i < results.length; i++) {
        if (results[i].ok) { ids.push(results[i].id); jxa.push(readJxaFields(refs[i])); at.push(i); }
    }
    var formatted = formatTasks(of, ids, jxa);
    for (var j = 0; j < at.length; j++) results[at[j]].task = formatted[j];
    return results;
}

// Projects are formatted inside OmniFocus like tasks. `note`, `status` and
// the task counts keep their JXA values: the in-app note text differs for
// some notes, the JXA status string is the output contract, and in-app
// `flattenedTasks` costs about 30 ms per project where one nested JXA batch
// read covers all. JXA projects have no `parentFolder`, so it was always null.
// JXA reports the id of a project's root task. A project created by a script
// has another id in-app, so it is found through that task.
var FORMAT_PROJECTS_SCRIPT = [
    "function iso(d) { return d ? new Date(Math.floor(d.getTime() / 1000) * 1000).toISOString() : null; }",
    "function fmt(p) {",
    "  if (!p) return null;",
    "  return {",
    "    id: p.id.primaryKey, name: p.name, note: '', status: 'active',",
    "    dueDate: iso(p.dueDate), deferDate: iso(p.deferDate),",
    "    effectiveDueDate: iso(p.effectiveDueDate), effectiveDeferDate: iso(p.effectiveDeferDate),",
    "    flagged: p.flagged, sequential: !!p.sequential, completed: p.completed,",
    "    completionDate: iso(p.completionDate), creationDate: iso(p.task.added), modificationDate: iso(p.task.modified),",
    "    parentFolder: null, tags: p.tags.map(function(g) { return g.name; }),",
    "    taskCount: 0, completedTaskCount: 0",
    "  };",
    "}",
    "return { ok: true, data: payload.formatProjectIds.map(function(id) { return fmt(Project.byIdentifier(id) || (Task.byIdentifier(id) || {}).project); }) };"
].join("\n");

/** A JXA status value as output: "active status" becomes "active"; unreadable is active. */
function projectStatusText(s) { return s ? s.toString().replace(" status", "").toLowerCase() : "active"; }

/**
 * Format the projects with these ids, in order; one object per id. `jxa`
 * holds each project's JXA-read `{ note, status, completed }`, parallel to
 * `ids`; `completed` is the batch-read flags of its flattened tasks.
 */
function formatProjects(of, ids, jxa) {
    if (ids.length === 0) return [];
    var result = runOmniAutomation(of, { formatProjectIds: ids }, FORMAT_PROJECTS_SCRIPT);
    if (!result.ok) throw new Error("Could not read projects: " + result.error);
    for (var i = 0; i < result.data.length; i++) {
        var r = result.data[i], j = jxa[i] || {};
        if (!r) throw new Error("Could not read projects: no project with ID " + ids[i]);
        r.id = ids[i];
        r.note = j.note || "";
        r.status = projectStatusText(j.status);
        r.taskCount = (j.completed || []).length;
        r.completedTaskCount = countOf(j.completed || [], true);
    }
    return result.data;
}

/** Format one JXA project reference. */
function formatProjectRef(of, project) {
    return formatProjects(of, [project.id()], [{
        note: safe(function() { return project.note(); }, ""),
        status: safe(function() { return project.status(); }, null),
        completed: safe(function() { return project.flattenedTasks.completed(); }, [])
    }])[0];
}

/** Completion flags per project of `spec`: one batch read, or one read per project when that fails. */
function completedByProject(spec) {
    var flags = safe(function() { return spec.flattenedTasks.completed(); }, null);
    if (flags) return flags;
    var projects = spec();
    flags = [];
    for (var i = 0; i < projects.length; i++) flags.push(safe(function() { return projects[i].flattenedTasks.completed(); }, []));
    return flags;
}

// ── Property application ────────────────────────────────────────────────────

function applyTaskProps(of, doc, task, p) {
    var changes = [];
    if (p.due === "clear") { task.dueDate = null; changes.push("due date cleared"); }
    else if (p.due) { var dueAt = resolveDate(of, p.due, "due"); setDateProp(task, "dueDate", "due date", dueAt); changes.push("due: " + p.due + " → " + formatLocalIso(dueAt)); }
    if (p.defer === "clear") { task.deferDate = null; changes.push("defer date cleared"); }
    else if (p.defer) { var deferAt = resolveDate(of, p.defer, "defer"); setDateProp(task, "deferDate", "defer date", deferAt); changes.push("defer: " + p.defer + " → " + formatLocalIso(deferAt)); }
    if (p.planned === "clear") { try { task.plannedDate = null; changes.push("planned date cleared"); } catch(e) { changes.push("planned clear failed: " + e.message); } }
    else if (p.planned) { var plannedAt = resolveDate(of, p.planned, "planned"); setDateProp(task, "plannedDate", "planned date", plannedAt); changes.push("planned: " + p.planned + " → " + formatLocalIso(plannedAt)); }
    if (p.flag) { task.flagged = true; changes.push("flagged"); }
    if (p.unflag) { task.flagged = false; changes.push("unflagged"); }
    if (p.estimate === "clear") { task.estimatedMinutes = null; changes.push("estimate cleared"); }
    else if (p.estimate !== null && p.estimate !== undefined && p.estimate > 0) { task.estimatedMinutes = p.estimate; changes.push("estimate: " + p.estimate + "min"); }
    if (p.sequential) { task.sequential = true; changes.push("set sequential"); }
    if (p.parallel) { task.sequential = false; changes.push("set parallel"); }
    if (p.repeat === "clear") { task.repetitionRule = null; changes.push("repetition cleared"); }
    else if (p.repeat) {
        var method = normalizeRepeatMethod(p.repeatMethod);
        task.repetitionRule = of.RepetitionRule({ ruleString: p.repeat, method: method });
        changes.push("repetition: " + p.repeat + " (" + method + ")");
    }
    if (p.tags) {
        for (var i = 0; i < p.tags.length; i++) {
            try {
                var lookup = findExistingTag(doc, p.tags[i]);
                if (lookup.error) { changes.push("tag failed (" + p.tags[i] + "): " + lookup.error); continue; }
                of.add(lookup.tag, { to: task.tags }); changes.push("tagged: " + p.tags[i]);
            } catch(e) { changes.push("tag failed (" + p.tags[i] + "): " + e.message); }
        }
    }
    if (p.removeTags) {
        for (var ri = 0; ri < p.removeTags.length; ri++) {
            try {
                var rtag = findTag(doc, p.removeTags[ri]);
                if (rtag) { of.remove(rtag, { from: task.tags }); changes.push("untagged: " + p.removeTags[ri]); }
                else { changes.push("tag not found: " + p.removeTags[ri]); }
            } catch(e) { changes.push("untag failed (" + p.removeTags[ri] + "): " + e.message); }
        }
    }
    return changes;
}

function markDone(task, incomplete) {
    if (incomplete) { try { task.markIncomplete(); } catch(e) { task.completed = false; } }
    else { try { task.markComplete(); } catch(e) { task.completed = true; } }
}

function appendNote(item, text) {
    var existing = item.note() || "";
    item.note = existing + (existing ? "\n" : "") + text;
}

function extractWarnings(changes) {
    return changes.filter(function(c) { return /(failed|not found|lookup failed|invalid)/i.test(c); });
}

/**
 * Apply the edits `task.update`, `inbox.process` and `bulk.update` share and
 * return the change list. `style` holds each op's strings and order.
 */
function applyEdits(of, doc, task, p, style) {
    var changes = [];
    function move() {
        if (!p.project) return;
        var pl = findExistingProject(doc, p.project);
        if (pl.project) { task.assignedContainer = pl.project; changes.push(style.moved + (style.movedToInput ? p.project : pl.project.name())); }
        else { changes.push(style.failed + pl.error); }
    }
    if (p.complete) { markDone(task); changes.push("completed"); }
    if (p.incomplete && style.incomplete) { markDone(task, true); changes.push(style.incomplete); }
    if (p.name) { task.name = p.name; changes.push("renamed → " + p.name); }
    if (style.skipEmptyNote ? p.note : p.note !== null && p.note !== undefined) { task.note = p.note; changes.push(style.note); }
    if (p.noteAppend) { appendNote(task, p.noteAppend); changes.push("note appended"); }
    if (style.moveFirst) move();
    changes = changes.concat(applyTaskProps(of, doc, task, p));
    if (!style.moveFirst) move();
    return changes;
}

function findTaskFromParams(doc, p, opts) {
    if (p.id) {
        var found = findTaskById(doc, p.id);
        return found ? { task: found } : { error: "Task not found with ID: " + p.id };
    }
    if (!p.query) return { error: "Task query or id required" };
    return findTaskByQuery(doc, p.query, opts);
}

function runOmniAutomation(of, payload, scriptBody) {
    var payloadJson = JSON.stringify(payload || {});
    var script = [
        "(function(){",
        "var payload = " + payloadJson + ";",
        "var __result = (function(){",
        scriptBody,
        "})();",
        "return JSON.stringify(__result);",
        "})()"
    ].join("\n");
    try {
        var result = of.evaluateJavascript(script);
        if (typeof result === "string") {
            try { result = JSON.parse(result); } catch(parseError) { return { ok: false, error: "Omni Automation returned invalid JSON: " + parseError.message }; }
        }
        if (!result || typeof result !== "object" || typeof result.ok !== "boolean") {
            return { ok: false, error: "Omni Automation returned malformed response" };
        }
        return result;
    } catch(e) {
        return { ok: false, error: "Omni Automation failed: " + e.message };
    }
}

// Omni Automation source shared by both notification scripts.
var NOTIFICATION_SCRIPT = [
    "var supported = (typeof Task !== \"undefined\") && Task.Notification && Task.Notification.Kind && typeof Task.byIdentifier === \"function\";",
    "if (!supported) return { ok: false, error: \"Task notifications are not supported by this OmniFocus version.\" };",
    "function serializeNotification(n) {",
    "  var K = Task.Notification.Kind;",
    "  // Each read falls back to null when the property throws.",
    "  function read(get) { try { return get(); } catch(_) { return null; } }",
    "  function date(d) { return d ? d.toISOString() : null; }",
    "  return {",
    "    id: n.id.primaryKey,",
    "    kind: n.kind === K.Absolute ? \"absolute\" : n.kind === K.DueRelative ? \"due-relative\" : \"unknown\",",
    "    absoluteFireDate: read(function() { return date(n.absoluteFireDate); }),",
    "    relativeFireOffsetSeconds: read(function() { return n.relativeFireOffset; }),",
    "    repeatIntervalSeconds: read(function() { return n.repeatInterval; }),",
    "    nextFireDate: read(function() { return date(n.nextFireDate); }),",
    "    initialFireDate: read(function() { return date(n.initialFireDate); }),",
    "    isSnoozed: read(function() { return n.isSnoozed; }),",
    "    usesFloatingTimeZone: read(function() { return n.usesFloatingTimeZone; })",
    "  };",
    "}",
    "function serializeAll(task) {",
    "  var out = [];",
    "  for (var i = 0; i < task.notifications.length; i++) out.push(serializeNotification(task.notifications[i]));",
    "  return out;",
    "}"
].join("\n");

/** ok(data), after attaching `notifications` to each of `tasks` when `include` is set. */
function okWithNotifications(of, data, tasks, include) {
    var taskIds = [];
    for (var i = 0; include && i < tasks.length; i++) {
        if (tasks[i] && tasks[i].id) taskIds.push(tasks[i].id);
    }
    if (taskIds.length === 0) return ok(data);
    var result = runOmniAutomation(of, { taskIds: taskIds }, [
        NOTIFICATION_SCRIPT,
        "var byTaskId = {};",
        "for (var i = 0; i < payload.taskIds.length; i++) {",
        "  var task = Task.byIdentifier(payload.taskIds[i]);",
        "  byTaskId[payload.taskIds[i]] = task ? serializeAll(task) : [];",
        "}",
        "return { ok: true, data: { byTaskId: byTaskId } };"
    ].join("\n"));
    if (!result.ok) return fail(result.error);
    var byTaskId = (result.data && result.data.byTaskId) ? result.data.byTaskId : {};
    for (var j = 0; j < tasks.length; j++) {
        if (tasks[j] && tasks[j].id) tasks[j].notifications = byTaskId[tasks[j].id] || [];
    }
    return ok(data);
}

// ── Operations ──────────────────────────────────────────────────────────────

var ops = {};

// ── Task operations ─────────────────────────────────────────────────────

// Build one task from a parameter bag. Shared by task.create and bulk.create.
// Returns { data } on success or { error, candidates } on failure.
function createTaskRecord(of, doc, p) {
    if (!p.name) return { error: "Task name required" };
    if (p.project && (p.parent || p.parentId)) return { error: "Use either project or parent, not both" };
    var parentTask = null, project = null;
    if (p.parentId) {
        parentTask = findTaskById(doc, p.parentId);
        if (!parentTask) return { error: "Parent task not found by ID: " + p.parentId };
    } else if (p.parent) {
        var r = findTaskByQuery(doc, p.parent);
        if (r.error) return { error: r.error, candidates: r.candidates };
        parentTask = r.task;
    } else if (p.project) {
        var pl = findExistingProject(doc, p.project);
        if (pl.error) return { error: pl.error, candidates: pl.candidates };
        project = pl.project;
    }
    var tp = { name: p.name }; if (p.note) tp.note = p.note;
    var task;
    if (parentTask) { task = of.Task(tp); parentTask.tasks.push(task); }
    else if (project) { task = of.Task(tp); project.tasks.push(task); }
    else { task = of.InboxTask(tp); doc.inboxTasks.push(task); }
    var changes = applyTaskProps(of, doc, task, p);
    var data = { id: task.id(), name: task.name(), task: formatTaskRef(of, task), changes: changes, warnings: extractWarnings(changes) };
    if (parentTask) {
        data.parent = { id: parentTask.id(), name: parentTask.name(), project: projectNameOf(parentTask) || "Inbox" };
    }
    return { data: data };
}

ops["task.create"] = function(of, doc, p) {
    var r = createTaskRecord(of, doc, p);
    if (r.error) return failFrom(r);
    return ok(r.data);
};

ops["task.get"] = function(of, doc, p) {
    if (!p.query) return fail("Task query required");
    var r = findTaskByQuery(doc, p.query, { searchCompleted: p.searchCompleted });
    if (r.error) return failFrom(r);
    var taskData = formatTaskRef(of, r.task);
    return okWithNotifications(of, taskData, [taskData], p.includeNotifications);
};

ops["task.update"] = function(of, doc, p) {
    var findResult = findTaskFromParams(doc, p);
    if (findResult.error) return failFrom(findResult);
    var task = findResult.task;
    var changes = applyEdits(of, doc, task, p, { incomplete: "marked incomplete", note: "note set", moved: "moved to project: ", failed: "project lookup failed: " });
    return ok({ id: task.id(), changes: changes, task: formatTaskRef(of, task) });
};

ops["task.complete"] = function(of, doc, p) {
    var findResult = findTaskFromParams(doc, p, { searchCompleted: p.incomplete });
    if (!p.id && p.query) {
        if (findResult.error && !findResult.candidates) {
            // A bare "not found" is misleading when the task exists in the opposite
            // completion state — search/list also hide completed tasks, so this is
            // the caller's only chance to learn the task is already done.
            var alt = findTaskByQuery(doc, p.query, { searchCompleted: !p.incomplete });
            if (alt.task) {
                if (p.incomplete) {
                    return fail("Task is already incomplete: \"" + alt.task.name() + "\" (id: " + alt.task.id() + ")");
                }
                var doneAt = safe(function() { return iso(alt.task.completionDate()); }, null);
                return fail("Task already completed: \"" + alt.task.name() + "\"" + (doneAt ? " (completed " + doneAt + ")" : "") + " (id: " + alt.task.id() + ")");
            }
            if (alt.candidates) {
                var altState = p.incomplete ? "incomplete" : "completed";
                return fail("No " + (p.incomplete ? "completed" : "incomplete") + " task matches \"" + p.query + "\", but " + altState + " tasks do", { candidates: alt.candidates });
            }
        }
    }
    if (findResult.error) return failFrom(findResult);
    var task = findResult.task, action = p.incomplete ? "uncompleted" : "completed";
    markDone(task, p.incomplete);
    return ok({ id: task.id(), name: task.name(), action: action, task: formatTaskRef(of, task) });
};

ops["task.delete"] = function(of, doc, p) {
    if (!p.query && !p.id) return fail("Task query or id required");
    if (!p.confirm) return fail("Delete requires confirm: true for safety");
    var findResult = findTaskFromParams(doc, p);
    if (findResult.error) return failFrom(findResult);
    var task = findResult.task;
    var name = task.name();
    of.delete(task);
    return ok({ id: p.id || task.id(), name: name, action: "deleted" });
};
ops["task.list"] = function(of, doc, p) {
    var filter = p.filter || "available";
    var limit = p.limit || (filter === "inbox" ? 50 : 20);

    if (filter === "inbox") {
        // Batch property access for performance
        var inbox = doc.inboxTasks;
        var ids = inbox.id(), completed = inbox.completed();
        var creationDates = safe(function() { return inbox.creationDate(); }, []);
        // limit caps returned results, not the scan window — completed tasks
        // linger in inboxTasks and may fill the front of the collection
        var order = [];
        for (var oi = 0; oi < ids.length; oi++) { if (!completed[oi]) order.push(oi); }
        if (p.newestFirst) {
            // sort before limiting, so --limit N returns the N newest items
            order.sort(function(a, b) {
                var ca = creationDates.length > a && creationDates[a] ? creationDates[a].getTime() : 0;
                var cb = creationDates.length > b && creationDates[b] ? creationDates[b].getTime() : 0;
                return cb - ca;
            });
        }
        var picked = [], pickedIdx = order.slice(0, limit);
        for (var n = 0; n < pickedIdx.length; n++) picked.push(ids[pickedIdx[n]]);
        var results = formatTasks(of, picked, pickJxaFields(inbox, pickedIdx, null, []));
        for (var r = 0; r < results.length; r++) {
            // The inbox row has always reported a task's own dates and flag as
            // the effective ones and never marked it blocked or completed.
            var t = results[r];
            t.effectiveDueDate = t.dueDate; t.effectiveDeferDate = t.deferDate; t.effectivePlannedDate = t.plannedDate;
            t.effectiveFlagged = t.flagged; t.completed = false; t.effectivelyCompleted = false;
            t.effectivelyDropped = t.dropped; t.completionDate = null; t.inInbox = true; t.blocked = false;
            t.project = "Inbox"; t.parentTask = null;
        }
        return okWithNotifications(of, results, results, p.includeNotifications);
    }

    // Non-inbox filters
    if (filter !== "flagged" && filter !== "available" && filter !== "due-soon" && filter !== "overdue" && filter !== "all") {
        return fail("Unknown filter: " + filter);
    }
    var now = new Date(), threeDays = new Date();
    threeDays.setDate(threeDays.getDate() + 3);
    // Batch property access — per-task Apple Events time out on large databases
    var ft = doc.flattenedTasks;
    var allCompleted = ft.completed(), allFlagged = ft.flagged(), allDueDates = ft.dueDate();
    var allBlocked = safe(function() { return ft.blocked(); }, []);
    var allIds = ft.id(), ids = [], idx = [];
    for (var i = 0; i < allCompleted.length && ids.length < limit; i++) {
        if (allCompleted[i]) continue;
        var include = false;
        switch (filter) {
            case "flagged": include = allFlagged[i]; break;
            case "available": include = !(allBlocked.length > i && allBlocked[i]); break;
            case "due-soon": var dd = allDueDates[i]; include = dd && dd < threeDays && dd >= now; break;
            case "overdue": var dd2 = allDueDates[i]; include = dd2 && dd2 < now; break;
            case "all": include = true; break;
        }
        if (include) { ids.push(allIds[i]); idx.push(i); }
    }
    var results = formatTasks(of, ids, pickJxaFields(ft, idx, null, allBlocked));
    return okWithNotifications(of, results, results, p.includeNotifications);
};

ops["task.search"] = function(of, doc, p) {
    if (!p.query) return fail("Search query required");
    var limit = p.limit || 50, seenIds = {}, ids = [], idx = [];
    var q = p.query.toLowerCase();
    // Batch property access — whose()'s _contains predicate is itself slow to
    // evaluate against thousands of tasks (cost scales with match count, not
    // with the limit): a broad query can match nearly the whole database and
    // time out before a single result is read. Read name/note/completed/id
    // once and match in JS instead, consistent with task.list/stats.
    var ft = doc.flattenedTasks;
    var allNames = ft.name(), allIds = ft.id(), allCompleted = ft.completed();
    var allNotes = safe(function() { return ft.note(); }, []);
    // Name hits come first, then note hits.
    var fields = [allNames, allNotes];
    for (var f = 0; f < fields.length; f++) {
        var values = fields[f];
        for (var i = 0; i < values.length && ids.length < limit; i++) {
            if (allCompleted[i]) continue;
            var value = values[i]; if (!value || value.toLowerCase().indexOf(q) === -1) continue;
            var id = allIds[i]; if (seenIds[id]) continue; seenIds[id] = true;
            ids.push(id); idx.push(i);
        }
    }
    return ok(formatTasks(of, ids, pickJxaFields(ft, idx, allNotes)));
};

ops["task.applyTag"] = function(of, doc, p) {
    if (!p.query && !p.id) return fail("Task query or id required");
    if (!p.tags || p.tags.length === 0) return fail("At least one tag required");
    var findResult = findTaskFromParams(doc, p);
    if (findResult.error) return failFrom(findResult);
    var task = findResult.task;
    // Validate ALL tags first (atomic)
    var resolved = [];
    for (var i = 0; i < p.tags.length; i++) {
        var lookup = findExistingTag(doc, p.tags[i]);
        if (lookup.error) return failFrom(lookup);
        resolved.push(lookup.tag);
    }
    var applied = [];
    for (var j = 0; j < resolved.length; j++) {
        of.add(resolved[j], { to: task.tags }); applied.push(resolved[j].name());
    }
    return ok({ id: task.id(), name: task.name(), applied: applied, task: formatTaskRef(of, task) });
};

// The five notification ops share the lookup and the script call. `params`
// builds the payload fields beside `op` and `taskId`.
function notificationOp(name, needsNotificationId, params) {
    return function(of, doc, p) {
        var findResult = findTaskFromParams(doc, p, { searchCompleted: true });
        if (findResult.error) return failFrom(findResult);
        if (needsNotificationId && !p.notificationId) return fail("notificationId required");
        var payload = params ? params(p) : {};
        payload.op = name;
        payload.taskId = findResult.task.id();
        var result = runOmniAutomation(of, payload, [
            NOTIFICATION_SCRIPT,
            "function findNotificationById(task, notificationId) {",
            "  for (var i = 0; i < task.notifications.length; i++) {",
            "    var n = task.notifications[i];",
            "    if (n.id && n.id.primaryKey === notificationId) return n;",
            "  }",
            "  return null;",
            "}",
            "try {",
            "  var task = Task.byIdentifier(payload.taskId);",
            "  if (!task) return { ok: false, error: \"Task not found with ID: \" + payload.taskId };",
            "  if (payload.op === \"list\") {",
            "    return { ok: true, data: { taskId: task.id.primaryKey, taskName: task.name, notifications: serializeAll(task) } };",
            "  }",
            "  if (payload.op === \"add\") {",
            "    var info = { kind: null };",
            "    if (payload.kind === \"absolute\") {",
            "      var ad = new Date(payload.at);",
            "      if (isNaN(ad.getTime())) return { ok: false, error: \"Invalid absolute date: \" + payload.at };",
            "      info.kind = Task.Notification.Kind.Absolute;",
            "      info.absoluteFireDate = ad;",
            "    } else if (payload.kind === \"due-relative\") {",
            "      if (payload.offsetSeconds === null || payload.offsetSeconds === undefined) return { ok: false, error: \"offsetSeconds is required for due-relative notifications\" };",
            "      info.kind = Task.Notification.Kind.DueRelative;",
            "      info.relativeFireOffset = payload.offsetSeconds;",
            "    } else {",
            "      return { ok: false, error: \"Unsupported notification kind: \" + payload.kind };",
            "    }",
            "    if (payload.repeatSeconds !== null && payload.repeatSeconds !== undefined) {",
            "      if (payload.repeatSeconds < 0) return { ok: false, error: \"repeatSeconds must be non-negative\" };",
            "      info.repeatInterval = payload.repeatSeconds;",
            "    }",
            "    var created = task.addNotification(info);",
            "    return { ok: true, data: { taskId: task.id.primaryKey, taskName: task.name, notification: serializeNotification(created), notifications: serializeAll(task) } };",
            "  }",
            "  if (payload.op === \"update\") {",
            "    var target = findNotificationById(task, payload.notificationId);",
            "    if (!target) return { ok: false, error: \"Notification not found with ID: \" + payload.notificationId };",
            "    var isAbsolute = target.kind === Task.Notification.Kind.Absolute;",
            "    var isDueRelative = target.kind === Task.Notification.Kind.DueRelative;",
            "    if (!isAbsolute && !isDueRelative) return { ok: false, error: \"Unsupported notification kind for update\" };",
            "    if (payload.at !== null && payload.at !== undefined) {",
            "      if (!isAbsolute) return { ok: false, error: \"Cannot set absolute fire date on due-relative notification\" };",
            "      var ud = new Date(payload.at);",
            "      if (isNaN(ud.getTime())) return { ok: false, error: \"Invalid absolute date: \" + payload.at };",
            "      target.absoluteFireDate = ud;",
            "    }",
            "    if (payload.offsetSeconds !== null && payload.offsetSeconds !== undefined) {",
            "      if (!isDueRelative) return { ok: false, error: \"Cannot set relative offset on absolute notification\" };",
            "      target.relativeFireOffset = payload.offsetSeconds;",
            "    }",
            "    if (payload.repeatMode === \"clear\") {",
            "      target.repeatInterval = 0;",
            "    } else if (payload.repeatMode === \"set\") {",
            "      if (payload.repeatSeconds < 0) return { ok: false, error: \"repeatSeconds must be non-negative\" };",
            "      target.repeatInterval = payload.repeatSeconds;",
            "    }",
            "    return { ok: true, data: { taskId: task.id.primaryKey, taskName: task.name, notification: serializeNotification(target), notifications: serializeAll(task) } };",
            "  }",
            "  if (payload.op === \"delete\") {",
            "    var toDelete = findNotificationById(task, payload.notificationId);",
            "    if (!toDelete) return { ok: false, error: \"Notification not found with ID: \" + payload.notificationId };",
            "    task.removeNotification(toDelete);",
            "    return { ok: true, data: { taskId: task.id.primaryKey, taskName: task.name, deletedId: payload.notificationId, notifications: serializeAll(task) } };",
            "  }",
            "  if (payload.op === \"clear\") {",
            "    if (!payload.confirm) return { ok: false, error: \"Clear requires confirm: true for safety\" };",
            "    var existing = [];",
            "    for (var i = 0; i < task.notifications.length; i++) existing.push(task.notifications[i]);",
            "    for (var j = 0; j < existing.length; j++) task.removeNotification(existing[j]);",
            "    return { ok: true, data: { taskId: task.id.primaryKey, taskName: task.name, cleared: existing.length, notifications: serializeAll(task) } };",
            "  }",
            "} catch (e) {",
            "  return { ok: false, error: e.message || String(e) };",
            "}"
        ].join("\n"));
        if (!result.ok) return fail(result.error);
        return ok(result.data);
    };
}

function orNull(value) { return value !== undefined ? value : null; }

ops["task.notification.list"] = notificationOp("list", false);

ops["task.notification.add"] = notificationOp("add", false, function(p) {
    return { kind: p.kind, at: p.at || null, offsetSeconds: orNull(p.offsetSeconds), repeatSeconds: orNull(p.repeatSeconds) };
});

ops["task.notification.update"] = notificationOp("update", true, function(p) {
    var repeatMode = "none", repeatSeconds = null;
    if (p.repeatSeconds === "clear") {
        repeatMode = "clear";
    } else if (p.repeatSeconds !== undefined && p.repeatSeconds !== null) {
        repeatMode = "set";
        repeatSeconds = p.repeatSeconds;
    }
    return {
        notificationId: p.notificationId, at: orNull(p.at), offsetSeconds: orNull(p.offsetSeconds),
        repeatMode: repeatMode, repeatSeconds: repeatSeconds
    };
});

ops["task.notification.delete"] = notificationOp("delete", true, function(p) {
    return { notificationId: p.notificationId };
});

ops["task.notification.clear"] = notificationOp("clear", false, function(p) {
    return { confirm: !!p.confirm };
});

// ── Project operations ──────────────────────────────────────────────────

ops["project.create"] = function(of, doc, p) {
    if (!p.name) return fail("Project name required");
    var existing = findProjectExact(doc, p.name);
    if (existing) return fail("Project already exists: \"" + existing.name() + "\"", { existingId: existing.id() });
    var normalizedStatus = null;
    if (p.status) {
        try { normalizedStatus = normalizeProjectStatus(p.status); }
        catch(e) { return fail(e.message); }
    }
    var targetFolder = null;
    if (p.folder) {
        targetFolder = findFolderLike(doc, p.folder);
        if (!targetFolder) return fail("Folder not found: \"" + p.folder + "\"");
    }
    var project = of.Project({ name: p.name });
    if (targetFolder) targetFolder.projects.push(project); else doc.projects.push(project);
    if (p.note) project.note = p.note;
    if (p.sequential) project.sequential = true;
    if (p.flag) project.flagged = true;
    if (normalizedStatus) project.status = normalizedStatus;
    return ok({ id: project.id(), name: project.name(), project: formatProjectRef(of, project) });
};

// Ops on one existing project share the reference check and the lookup.
// `precheck(p)` returns an error string or null and runs before the lookup.
function projectOp(precheck, run) {
    return function(of, doc, p) {
        if (!p.query && !p.id) return fail("Project query or id required");
        var error = precheck && precheck(p);
        if (error) return fail(error);
        var r = findProject(doc, p);
        if (r.error) return failFrom(r);
        return run(of, doc, p, r.project);
    };
}

ops["project.get"] = projectOp(null, function(of, doc, p, project) {
    var result = formatProjectRef(of, project);
    // Add computed fields
    var overdueCount = 0, now = new Date();
    try {
        // Batch property access — per-task Apple Events time out on large databases
        var opt = project.flattenedTasks;
        var optCompleted = opt.completed(), optDueDates = opt.dueDate();
        for (var j = 0; j < optCompleted.length; j++) {
            if (!optCompleted[j] && optDueDates[j] && optDueDates[j] < now) overdueCount++;
        }
    } catch(e) {}
    result.overdueCount = overdueCount;
    result.completionPercentage = result.taskCount > 0 ? Math.round((result.completedTaskCount / result.taskCount) * 100) : 0;
    return ok(result);
});

ops["project.list"] = function(of, doc, p) {
    var spec = doc.flattenedProjects;
    if (p.folder) {
        var tf = findFolderLike(doc, p.folder);
        if (!tf) return fail("Folder not found: \"" + p.folder + "\"");
        spec = tf.flattenedProjects;
    }
    var names = spec.name(), ns = null, statuses = null;
    if (p.status) {
        try { ns = normalizeProjectStatus(p.status); } catch(e) { return fail("Invalid status: " + p.status); }
    }
    if (p.status || p.full || p.count) statuses = spec.status();
    // Plain names need no task read.
    var done = p.full || p.count || p.activeOnly ? completedByProject(spec) : [];
    var keep = [];
    for (var j = 0; j < names.length; j++) {
        if (p.search && names[j].toLowerCase().indexOf(p.search.toLowerCase()) === -1) continue;
        if (ns && statuses[j].toString() !== ns) continue;
        if (p.activeOnly && countOf(done[j] || [], false) === 0) continue;
        keep.push(j);
        if (p.limit && keep.length >= p.limit) break;
    }
    if (!p.full) {
        var ids = p.count ? spec.id() : [];
        return ok(keep.map(function(i) {
            if (!p.count) return names[i];
            return { id: ids[i], name: names[i], status: projectStatusText(statuses[i]), taskCount: (done[i] || []).length };
        }));
    }
    var allIds = spec.id(), notes = spec.note();
    return ok(formatProjects(of, keep.map(function(i) { return allIds[i]; }), keep.map(function(i) {
        return { note: notes[i], status: statuses[i], completed: done[i] };
    })));
};

ops["project.update"] = projectOp(null, function(of, doc, p, project) {
    var changes = [];
    if (p.name) { project.name = p.name; changes.push("renamed → " + p.name); }
    if (p.note !== null && p.note !== undefined) { project.note = p.note; changes.push("note set"); }
    if (p.noteAppend) { appendNote(project, p.noteAppend); changes.push("note appended"); }
    if (p.status) { try { project.status = normalizeProjectStatus(p.status); changes.push("status → " + p.status); } catch(e) { changes.push("status failed: " + e.message); } }
    if (p.sequential) { project.sequential = true; changes.push("set sequential"); }
    if (p.parallel) { project.sequential = false; changes.push("set parallel"); }
    if (p.flag) { project.flagged = true; changes.push("flagged"); }
    if (p.unflag) { project.flagged = false; changes.push("unflagged"); }
    if (p.folder) {
        var tf = findFolderLike(doc, p.folder);
        if (tf) { try { of.move(project, { to: tf }); changes.push("moved to folder: " + tf.name()); } catch(e) { changes.push("folder move failed: " + e.message); } }
        else { changes.push("folder not found: " + p.folder); }
    }
    return ok({ id: project.id(), changes: changes, project: formatProjectRef(of, project) });
});

ops["project.rename"] = projectOp(function(p) { return p.newName ? null : "New name required"; }, function(of, doc, p, project) {
    var conflict = findProjectExact(doc, p.newName);
    if (conflict && conflict.id() !== project.id()) return fail("A project named \"" + p.newName + "\" already exists");
    var oldName = project.name();
    project.name = p.newName;
    return ok({ id: project.id(), oldName: oldName, newName: p.newName, project: formatProjectRef(of, project) });
});

ops["project.delete"] = projectOp(function(p) { return p.confirm ? null : "Delete requires confirm: true for safety"; }, function(of, doc, p, project) {
    var name = project.name(), id = project.id();
    of.delete(project);
    return ok({ id: id, name: name, action: "deleted" });
});

// ── Tag operations ──────────────────────────────────────────────────────

ops["tag.create"] = function(of, doc, p) {
    if (!p.name) return fail("Tag name required");
    var existing = findTag(doc, p.name);
    if (existing) return fail("Tag already exists: \"" + p.name + "\"");
    var tag = of.Tag({ name: p.name }); doc.tags.push(tag);
    return ok({ id: tag.id(), name: tag.name() });
};

ops["tag.list"] = function(of, doc, p) {
    var spec = doc.flattenedTags, tags = spec(), names = spec.name(), results = [];
    for (var i = 0; i < tags.length; i++) {
        var tag = tags[i];
        if (p.search && names[i].toLowerCase().indexOf(p.search.toLowerCase()) === -1) continue;
        // Batch property access — per-task Apple Events time out on large databases.
        // Read once per tag (not per task) via the tasks specifier, not tag.tasks().
        var completedFlags = null;
        if (p.activeOnly || p.count) {
            completedFlags = safe(function() { return tag.tasks.completed(); }, []);
        }
        if (p.activeOnly && countOf(completedFlags, false) === 0) continue;
        if (p.count) {
            results.push({ name: names[i], id: tag.id(), taskCount: completedFlags.length, activeTaskCount: countOf(completedFlags, false) });
        } else {
            results.push(names[i]);
        }
        if (p.limit && results.length >= p.limit) break;
    }
    return ok(results);
};

ops["tag.rename"] = function(of, doc, p) {
    if (!p.oldName || !p.newName) return fail("Both oldName and newName required");
    var lookup = findExistingTag(doc, p.oldName), tag = lookup.tag;
    if (!tag) return failFrom(lookup);
    var conflict = findTag(doc, p.newName);
    if (conflict) return fail("A tag named \"" + p.newName + "\" already exists");
    tag.name = p.newName;
    return ok({ oldName: p.oldName, newName: p.newName });
};

ops["tag.delete"] = function(of, doc, p) {
    if (!p.name) return fail("Tag name required");
    if (!p.confirm) return fail("Delete requires confirm: true for safety");
    var lookup = findExistingTag(doc, p.name), tag = lookup.tag;
    if (!tag) return failFrom(lookup);
    var name = tag.name();
    of.delete(tag);
    return ok({ name: name, action: "deleted" });
};

ops["tag.tasks"] = function(of, doc, p) {
    if (!p.tagName) return fail("Tag name required");
    var lookup = findExistingTag(doc, p.tagName);
    if (lookup.error) return failFrom(lookup);
    var limit = p.limit || 50, ids = [], idx = [];
    // Batch property access — per-task Apple Events time out on large databases.
    // Read completed() and id() once via the tasks specifier, then format
    // the surviving ids in one call.
    var completedFlags = safe(function() { return lookup.tag.tasks.completed(); }, []);
    var tagTaskIds = completedFlags.length ? lookup.tag.tasks.id() : [];
    for (var i = 0; i < completedFlags.length && ids.length < limit; i++) {
        if (!completedFlags[i]) { ids.push(tagTaskIds[i]); idx.push(i); }
    }
    return ok(formatTasks(of, ids, pickJxaFields(lookup.tag.tasks, idx)));
};

// ── Folder operations ───────────────────────────────────────────────────

ops["folder.create"] = function(of, doc, p) {
    if (!p.name) return fail("Folder name required");
    var same = firstNamed(doc.flattenedFolders, function(n) { return n === p.name; });
    if (same) return fail("Folder already exists: \"" + p.name + "\"");
    var parentFolder = null;
    if (p.parent) {
        parentFolder = findFolderLike(doc, p.parent);
        if (!parentFolder) return fail("Parent folder not found: \"" + p.parent + "\"");
    }
    var folder = of.Folder({ name: p.name });
    if (parentFolder) parentFolder.folders.push(folder); else doc.folders.push(folder);
    return ok({ id: folder.id(), name: folder.name(), parentFolder: parentFolder ? parentFolder.name() : null });
};

ops["folder.list"] = function(of, doc, p) {
    var spec = doc.flattenedFolders, folders = spec(), names = spec.name(), results = [];
    for (var i = 0; i < folders.length; i++) {
        var f = folders[i];
        if (p.search && names[i].toLowerCase().indexOf(p.search.toLowerCase()) === -1) continue;
        if (p.count) {
            var pc = safe(function() { return f.flattenedProjects().length; }, 0);
            var pf = safe(function() { var pfr = f.parentFolder(); return pfr ? pfr.name() : null; }, null);
            results.push({ id: f.id(), name: names[i], parentFolder: pf, projectCount: pc });
        } else {
            results.push(names[i]);
        }
        if (p.limit && results.length >= p.limit) break;
    }
    return ok(results);
};

// ── Inbox operations ────────────────────────────────────────────────────

ops["inbox.list"] = function(of, doc, p) {
    return ops["task.list"](of, doc, { filter: "inbox", limit: p.limit || 50, newestFirst: !!p.newestFirst });
};

ops["inbox.process"] = function(of, doc, p) {
    if (!p.id) return fail("Task ID required");
    var task = null;
    try {
        var inboxTasks = doc.inboxTasks();
        for (var i = 0; i < inboxTasks.length; i++) {
            if (inboxTasks[i].id() === p.id) { task = inboxTasks[i]; break; }
        }
        if (!task) task = findTaskById(doc, p.id);
    } catch(e) { return fail("Error searching for task: " + e.message); }
    if (!task) return fail("Task not found with ID: " + p.id);

    if (p.dryRun) {
        var planned = [];
        if (p.name) planned.push("rename → " + p.name);
        if (p.project) planned.push("move → " + p.project);
        if (p.tags && p.tags.length) planned.push("add tags: " + p.tags.join(", "));
        if (p.due) planned.push(p.due === "clear" ? "clear due" : "due → " + p.due);
        if (p.defer) planned.push(p.defer === "clear" ? "clear defer" : "defer → " + p.defer);
        if (p.planned) planned.push(p.planned === "clear" ? "clear planned" : "planned → " + p.planned);
        if (p.complete) planned.push("complete");
        if (p["delete"]) planned.push("DELETE");
        return ok({ id: p.id, dryRun: true, name: task.name(), planned: planned });
    }

    if (p["delete"]) {
        if (!p.confirm) return fail("Delete requires confirm: true for safety");
        var name = task.name();
        of.delete(task);
        return ok({ id: p.id, changes: ["deleted"], name: name });
    }

    var changes = applyEdits(of, doc, task, p, { note: "note set", moveFirst: true, moved: "moved to project: ", failed: "project lookup failed: " });
    return ok({ id: p.id, changes: changes, task: formatTaskRef(of, task) });
};

// ── Forecast ────────────────────────────────────────────────────────────

ops["forecast"] = function(of, doc, p) {
    var upcomingDays = p.days || 3;
    var includeFlagged = p.includeFlagged || false;
    var includeAvailable = p.includeAvailable || false;

    var now = new Date();
    var todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0);
    var todayEnd = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999);
    var yesterdayEnd = new Date(todayStart.getTime() - 1);
    var upcomingEnd = new Date(todayStart); upcomingEnd.setDate(upcomingEnd.getDate() + upcomingDays); upcomingEnd.setHours(23, 59, 59, 999);
    var todayStr = now.getFullYear() + "-" + String(now.getMonth() + 1).padStart(2, "0") + "-" + String(now.getDate()).padStart(2, "0");

    // Batch property access
    var tasks = doc.flattenedTasks;
    var allCompleted = tasks.completed(), allDueDates = tasks.dueDate(), allDeferDates = tasks.deferDate();
    var allFlagged = tasks.flagged(), allIds = tasks.id();
    var allEstimates = safe(function() { return tasks.estimatedMinutes(); }, []);
    var allPlannedDates = safe(function() { return tasks.plannedDate(); }, []);
    // A task inside a completed/dropped project (or parent task) keeps its own
    // completed flag false — only the effective status reflects the container.
    var allEffCompleted = safe(function() { return tasks.effectivelyCompleted(); }, []);
    var allEffDropped = safe(function() { return tasks.effectivelyDropped(); }, []);
    var total = allCompleted.length;

    var overdueIdx = [], dueTodayIdx = [], plannedTodayIdx = [], deferredTodayIdx = [];
    var flaggedIdx = [], upcomingIdx = [], availableIdx = [];

    for (var i = 0; i < total; i++) {
        if (allCompleted[i]) continue;
        if (allEffCompleted.length > i && allEffCompleted[i]) continue;
        if (allEffDropped.length > i && allEffDropped[i]) continue;
        var due = allDueDates[i], defer = allDeferDates[i];
        var planned = allPlannedDates.length > i ? allPlannedDates[i] : null;
        if (defer && defer > todayEnd && (!due || due > todayEnd) && (!planned || planned > todayEnd)) continue;
        if (due && due < todayStart) { overdueIdx.push(i); continue; }
        if (due && due >= todayStart && due <= todayEnd) { dueTodayIdx.push(i); continue; }
        if (planned && planned >= todayStart && planned <= todayEnd) { plannedTodayIdx.push(i); continue; }
        if (defer && defer > yesterdayEnd && defer <= todayEnd && (!due || due > todayEnd)) { deferredTodayIdx.push(i); continue; }
        if (includeFlagged && allFlagged[i]) { flaggedIdx.push(i); continue; }
        if (due && due > todayEnd && due <= upcomingEnd) { upcomingIdx.push(i); continue; }
        if (includeAvailable && availableIdx.length < 20 && (!defer || defer <= todayEnd)) availableIdx.push(i);
    }

    var forecastIdx = overdueIdx.concat(dueTodayIdx, plannedTodayIdx, deferredTodayIdx, flaggedIdx, upcomingIdx, availableIdx.slice(0, 10));
    var forecastIds = [];
    for (var fi = 0; fi < forecastIdx.length; fi++) forecastIds.push(allIds[forecastIdx[fi]]);
    var formatted = formatTasks(of, forecastIds, pickJxaFields(tasks, forecastIdx)), byIdx = {};
    for (var fj = 0; fj < forecastIdx.length; fj++) byIdx[forecastIdx[fj]] = formatted[fj];
    // The forecast row keeps its own key order, its batch-read estimate and
    // fixed open-state flags.
    var FORECAST_KEYS = ("name id note dueDate deferDate plannedDate effectiveDueDate effectiveDeferDate effectivePlannedDate " +
        "flagged effectiveFlagged project parentTask tags estimatedMinutes sequential blocked repetitionRule childCount " +
        "creationDate modificationDate completed dropped effectivelyCompleted effectivelyDropped completionDate inInbox daysOverdue").split(" ");
    function fmtIdx(idx) {
        var t = byIdx[idx], due = allDueDates[idx], row = {};
        t.completed = t.dropped = t.effectivelyCompleted = t.effectivelyDropped = t.inInbox = false;
        t.completionDate = null;
        t.estimatedMinutes = allEstimates.length > idx ? allEstimates[idx] : null;
        t.daysOverdue = due ? Math.floor((now.getTime() - due.getTime()) / 86400000) : null;
        for (var k = 0; k < FORECAST_KEYS.length; k++) row[FORECAST_KEYS[k]] = t[FORECAST_KEYS[k]];
        return row;
    }

    function cmpDate(a, b) { if (!a && !b) return 0; if (!a) return 1; if (!b) return -1; return new Date(a).getTime() - new Date(b).getTime(); }
    var overdue = overdueIdx.map(fmtIdx).sort(function(a,b) { return cmpDate(a.dueDate, b.dueDate); });
    var dueToday = dueTodayIdx.map(fmtIdx).sort(function(a,b) { return cmpDate(a.dueDate, b.dueDate); });
    var plannedToday = plannedTodayIdx.map(fmtIdx).sort(function(a,b) { return cmpDate(a.plannedDate, b.plannedDate); });
    var deferredToday = deferredTodayIdx.map(fmtIdx);
    var flaggedTasks = flaggedIdx.map(fmtIdx);
    var upcoming = upcomingIdx.map(fmtIdx).sort(function(a,b) { return cmpDate(a.dueDate, b.dueDate); });
    var availableNext = availableIdx.slice(0, 10).map(fmtIdx);

    var todayTasks = overdue.concat(dueToday).concat(plannedToday).concat(deferredToday);
    if (includeFlagged) todayTasks = todayTasks.concat(flaggedTasks);
    var totalEst = 0;
    for (var k = 0; k < todayTasks.length; k++) {
        if (todayTasks[k].estimatedMinutes) totalEst += todayTasks[k].estimatedMinutes;
    }

    var dragAlerts = [];
    for (var m = 0; m < overdue.length; m++) {
        if (overdue[m].daysOverdue >= 3) {
            dragAlerts.push({
                name: overdue[m].name, id: overdue[m].id, daysOverdue: overdue[m].daysOverdue,
                suggestion: overdue[m].daysOverdue >= 7
                    ? "Overdue 7+ days — needs re-evaluation"
                    : "Overdue 3+ days — consider re-prioritizing"
            });
        }
    }

    return ok({
        meta: {
            generatedAt: now.toISOString(), today: todayStr, upcomingDays: upcomingDays,
            totalEstimatedMinutes: totalEst,
            counts: { overdue: overdue.length, dueToday: dueToday.length, plannedToday: plannedToday.length, deferredToday: deferredToday.length, flagged: flaggedTasks.length, upcoming: upcoming.length, availableNext: availableNext.length },
            dragAlerts: dragAlerts
        },
        overdue: overdue, due_today: dueToday, planned_today: plannedToday,
        deferred_today: deferredToday, flagged: flaggedTasks, upcoming: upcoming, available_next: availableNext
    });
};

// ── Review ──────────────────────────────────────────────────────────────

// Reading a task in-app takes about 5 ms. Batch reads of the same fields take
// about 700 ms for any number of matches (2,500 tasks), so they win from here.
var COMPLETED_BATCH_MIN = 120;

// `noteText.string` is the JXA note; the in-app `note` writes out link URLs.
var COMPLETED_SCRIPT = [
    "return { ok: true, data: payload.formatCompletedIds.map(function(id) {",
    "  var t = Task.byIdentifier(id), proj = t && t.containingProject;",
    "  return t && { completed: t.completed, name: t.name, note: t.noteText.string, project: proj ? proj.name : null,",
    "    tags: t.tags.map(function(g) { return g.name; }), estimatedMinutes: t.estimatedMinutes };",
    "}) };"
].join("\n");

/**
 * The completed tasks of `ft` whose completion date passes `inPeriod`. Only the
 * dates are read when none matches. `whose()` is no alternative: each read on
 * it takes about 20 ms per match.
 */
function completedRows(of, ft, inPeriod) {
    var dates = ft.completionDate(), idx = [], rows = null;
    for (var i = 0; i < dates.length; i++) { if (dates[i] && inPeriod(dates[i])) idx.push(i); }
    if (idx.length === 0) return [];
    var allIds = ft.id(), ids = idx.map(function(n) { return allIds[n]; });
    if (idx.length >= COMPLETED_BATCH_MIN) rows = safe(function() {
        var all = {
            completed: ft.completed(), name: ft.name(), note: ft.note(), project: ft.containingProject.name(),
            tags: ft.tags.name(), estimatedMinutes: ft.estimatedMinutes()
        };
        return idx.map(function(n) { var row = {}; for (var key in all) row[key] = all[key][n]; return row; });
    }, null);
    if (!rows) {
        var result = runOmniAutomation(of, { formatCompletedIds: ids }, COMPLETED_SCRIPT);
        if (!result.ok) throw new Error("Could not read tasks: " + result.error);
        rows = result.data;
    }
    for (var r = 0; r < rows.length; r++) { if (rows[r]) { rows[r].id = ids[r]; rows[r].date = dates[idx[r]]; } }
    return rows.filter(function(row) { return row && row.completed; });
}

ops["review"] = function(of, doc, p) {
    var days = p.days || 7;
    var now = new Date();
    var cutoff = new Date(now); cutoff.setDate(cutoff.getDate() - days);
    cutoff.setHours(0, 0, 0, 0);

    var rows = completedRows(of, doc.flattenedTasks, function(d) { return d >= cutoff; });
    var completedTasks = [], byProject = {}, byDay = {};
    var totalEst = 0;

    for (var k = 0; k < rows.length; k++) {
        var row = rows[k], cd = row.date;

        var task = {
            name: row.name, id: row.id, note: row.note || "",
            project: row.project || "No Project", tags: row.tags || [],
            completionDate: cd.toISOString(), estimatedMinutes: row.estimatedMinutes
        };
        completedTasks.push(task);

        if (task.estimatedMinutes) totalEst += task.estimatedMinutes;

        var dayKey = cd.getFullYear() + "-" + String(cd.getMonth() + 1).padStart(2, "0") + "-" + String(cd.getDate()).padStart(2, "0");
        byDay[dayKey] = (byDay[dayKey] || 0) + 1;
        byProject[task.project] = (byProject[task.project] || 0) + 1;
    }

    // Active project progress
    var spec = doc.flattenedProjects, names = spec.name(), projectProgress = [];
    var statuses = safe(function() { return spec.status(); }, []);
    // Batch property access — per-task Apple Events time out on large databases,
    // and formatProjects takes about 7 ms per project for fields unused here
    var done = completedByProject(spec);
    for (var j = 0; j < names.length; j++) {
        if (statuses[j] && statuses[j].toString() !== "active status") continue;
        var flags = done[j] || [], tc = flags.length, cc = countOf(flags, true);
        if (tc > 0) projectProgress.push({ name: names[j], taskCount: tc, completedCount: cc, percentage: Math.round((cc / tc) * 100) });
    }

    return ok({
        meta: { generatedAt: now.toISOString(), periodStart: cutoff.toISOString(), periodEnd: now.toISOString(), daysReviewed: days },
        completedTasks: completedTasks,
        summary: { totalCompleted: completedTasks.length, byProject: byProject, byDay: byDay, totalEstimatedMinutes: totalEst },
        projectProgress: projectProgress
    });
};

// ── Stats ───────────────────────────────────────────────────────────────

ops["stats"] = function(of, doc) {
    var now = new Date(), threeDays = new Date(); threeDays.setDate(threeDays.getDate() + 3);
    // Batch property access — per-task Apple Events time out on large databases
    var ft = doc.flattenedTasks;
    var allCompleted = ft.completed(), allFlagged = ft.flagged(), allDueDates = ft.dueDate();
    var allEstimates = safe(function() { return ft.estimatedMinutes(); }, []);
    var allBlocked = safe(function() { return ft.blocked(); }, []);
    var allRepetition = safe(function() { return ft.repetitionRule(); }, []);
    var allSequential = safe(function() { return ft.sequential(); }, []);
    var total = allCompleted.length, incomplete = 0, completed = 0, flagged = 0, overdue = 0, dueSoon = 0;
    var available = 0, blocked = 0, withEst = 0, totalEst = 0, repeating = 0, sequential = 0;

    for (var i = 0; i < total; i++) {
        if (allCompleted[i]) { completed++; continue; }
        incomplete++;
        if (allFlagged[i]) flagged++;
        var dd = allDueDates[i];
        if (dd) { if (dd < now) overdue++; else if (dd < threeDays) dueSoon++; }
        if (allBlocked.length > i && allBlocked[i]) blocked++; else available++;
        var est = allEstimates.length > i ? allEstimates[i] : null;
        if (est) { withEst++; totalEst += est; }
        if (allRepetition.length > i && allRepetition[i]) repeating++;
        if (allSequential.length > i && allSequential[i]) sequential++;
    }

    // Count only unprocessed (incomplete) inbox items — completed tasks
    // linger in inboxTasks until cleanup and would inflate the number
    var inboxCount = countOf(doc.inboxTasks.completed(), false);

    var statuses = doc.flattenedProjects.status();
    var pTotal = 0, pActive = 0, pOnHold = 0, pCompleted = 0, pDropped = 0;
    for (var j = 0; j < statuses.length; j++) {
        pTotal++;
        try {
            var s = statuses[j].toString();
            if (s === "active status") pActive++;
            else if (s === "on hold status") pOnHold++;
            else if (s === "done status") pCompleted++;
            else if (s === "dropped status") pDropped++;
        } catch(e) { pActive++; }
    }

    return ok({
        tasks: { total: total, incomplete: incomplete, completed: completed, inbox: inboxCount, flagged: flagged, overdue: overdue, dueSoon: dueSoon, available: available, blocked: blocked, withEstimates: withEst, totalEstimatedMinutes: totalEst, repeating: repeating, sequential: sequential },
        projects: { total: pTotal, active: pActive, onHold: pOnHold, completed: pCompleted, dropped: pDropped }
    });
};

// ── Bulk operations ─────────────────────────────────────────────────────

ops["bulk.create"] = function(of, doc, p) {
    if (!p.tasks || !Array.isArray(p.tasks)) return fail("tasks array required");
    if (p.tasks.length > 100) return fail("Bulk create limited to 100 per batch");
    var results = [];
    for (var i = 0; i < p.tasks.length; i++) {
        var input = p.tasks[i];
        try {
            var r = createTaskRecord(of, doc, input);
            if (r.error) { results.push({ ok: false, error: r.error, name: input.name }); continue; }
            var item = r.data; item.ok = true;
            results.push(item);
        } catch(e) { results.push({ ok: false, error: e.message, name: input.name }); }
    }
    return ok(results);
};

ops["bulk.update"] = function(of, doc, p) {
    if (!p.updates || !Array.isArray(p.updates)) return fail("updates array required");
    if (p.updates.length > 100) return fail("Bulk update limited to 100 per batch");
    var results = [], refs = [];
    for (var i = 0; i < p.updates.length; i++) {
        var input = p.updates[i];
        try {
            if (!input.id) { results.push({ ok: false, error: "Task ID required" }); continue; }
            var task = findTaskById(doc, input.id);
            if (!task) { results.push({ ok: false, error: "Task not found", id: input.id }); continue; }
            var changes = applyEdits(of, doc, task, input, {
                incomplete: "uncompleted", note: "note updated", skipEmptyNote: true, moved: "moved to ", movedToInput: true, failed: "project move failed: "
            });
            refs[results.length] = task;
            results.push({ ok: true, id: task.id(), changes: changes, task: null });
        } catch(e) { results.push({ ok: false, error: e.message, id: input.id }); }
    }
    return ok(fillFormattedTasks(of, results, refs));
};

ops["bulk.complete"] = function(of, doc, p) {
    if (!p.ids || !Array.isArray(p.ids)) return fail("ids array required");
    if (p.ids.length > 100) return fail("Bulk complete limited to 100 per batch");
    var results = [], refs = [];
    for (var i = 0; i < p.ids.length; i++) {
        try {
            var task = findTaskById(doc, p.ids[i]);
            if (!task) { results.push({ ok: false, error: "Task not found", id: p.ids[i] }); continue; }
            markDone(task, p.incomplete);
            refs[results.length] = task;
            results.push({ ok: true, id: task.id(), name: task.name(), task: null });
        } catch(e) { results.push({ ok: false, error: e.message, id: p.ids[i] }); }
    }
    return ok(fillFormattedTasks(of, results, refs));
};

// ── Collect completed ───────────────────────────────────────────────────

ops["collect"] = function(of, doc, p) {
    var days = p.days || 7;
    var cutoff = new Date(); cutoff.setDate(cutoff.getDate() - days); cutoff.setHours(0, 0, 0, 0);
    var rows = completedRows(of, doc.flattenedTasks, function(d) { return d > cutoff; });
    return ok(rows.map(function(t) {
        return {
            omnifocus_id: t.id, name: t.name, project: t.project || "No Project",
            completion_date: iso(t.date),
            tags: t.tags || [], estimated_minutes: t.estimatedMinutes || null,
            note: t.note || ""
        };
    }));
};

// ── Dispatcher ──────────────────────────────────────────────────────────────

// Large command payloads (bulk ops, long notes) are piped through stdin
// instead of argv, which has a hard size limit (ARG_MAX). The TS side sends
// the literal argument "@stdin" to signal this.
function readCommandFromStdin() {
    ObjC.import('Foundation');
    var data = $.NSFileHandle.fileHandleWithStandardInput.readDataToEndOfFile;
    var str = ObjC.unwrap($.NSString.alloc.initWithDataEncoding(data, $.NSUTF8StringEncoding));
    if (typeof str !== "string") throw new Error("stdin was not valid UTF-8");
    return str;
}

function run(args) {
    if (args.length === 0) return fail("Command JSON required as first argument");
    var commandJson = args[0];
    if (commandJson === "@stdin") {
        try { commandJson = readCommandFromStdin(); }
        catch(e) { return fail("Failed to read command JSON from stdin: " + e.message); }
    }
    var cmd;
    try { cmd = JSON.parse(commandJson); } catch(e) { return fail("Invalid command JSON: " + e.message); }
    if (!cmd.op) return fail("Missing 'op' in command");

    var handler = ops[cmd.op];
    if (!handler) return fail("Unknown operation: " + cmd.op);

    // Application() throws when OmniFocus is not installed; keep that inside
    // a try so the CLI gets a structured failure instead of raw osascript stderr.
    var of, doc;
    try {
        of = Application('OmniFocus');
        of.includeStandardAdditions = true;
        doc = of.defaultDocument;
    } catch(e) {
        return fail("OmniFocus could not be opened: " + e.message);
    }

    try {
        return handler(of, doc, cmd.params || {});
    } catch(e) {
        return fail("Operation '" + cmd.op + "' failed: " + e.message);
    }
}
