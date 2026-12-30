// Copyright © 2026 Wayne Davies. Free software under the GNU General Public License, version 3 or later.
// See LICENSE for the full text.
// SPDX-License-Identifier: GPL-3.0-or-later

// What the phone does to tasks. The changes are the desktop's own (src/taskModel.ts,
// src/tasksq/edits.ts), so a repeating task behaves the same on both; only Undo is the phone's,
// as the desktop's is kept by the app itself.

import { invoke } from "@tauri-apps/api/core";
import moment from "moment";
import { api, TaskDateKind, TaskRow } from "../../src/api";
import { fmtShortDate } from "../../src/md/dates";
import { effortMinutes, fmtEffort, projectName } from "../../src/gtd";
import { plainText } from "../../src/md/plainText";
import { localToday } from "../../src/md/taskQuery";
import { withoutFields } from "../../src/taskFields";
import { taskLabel } from "../../src/md/TaskBlock";
import { TASK_DATE_RE } from "../../src/taskDates";
import { changeTaskEdit, reportEditError, retitled, toggleTaskEdit } from "../../src/taskModel";
import { completion, inQuote } from "../../src/tasksq/edits";
import { PriorityName } from "../../src/tasksq/fields";
import { PRIORITY_LABEL } from "../../src/tasksq/task";
import { Store } from "../../src/store";
import { toast } from "../../src/Toast";

export type TaskRef = Pick<TaskRow, "path" | "line" | "lineText">;

/** The task shown beside the list on a tablet, as its line is now. */
export const chosenTask = new Store<TaskRef | null>(null);

/** The chosen task among all of them: by its line's words, else whatever is now at its line (it was
 *  changed on the desktop). */
export function findChosen(all: TaskRow[], c: TaskRef): TaskRow | undefined {
  const here = all.filter((t) => t.path === c.path);
  const same = here.filter((t) => t.lineText === c.lineText);
  return same.find((t) => t.line === c.line) ?? same[0] ?? here.find((t) => t.line === c.line);
}

/** Keeps the chosen task chosen when its line changes. */
function follow(was: TaskRef, now: { line: number; lineText: string }) {
  const c = chosenTask.get();
  if (c && c.path === was.path && c.lineText === was.lineText) chosenTask.set({ path: was.path, ...now });
}

/** A task's words, without the project it ends with, its dates, tags, links' brackets and fields, which a row shows apart. */
export function taskWords(text: string): string {
  const bare = withoutFields(taskLabel(text).replace(TASK_DATE_RE, " ")).replace(/(^|\s)#[^\s#]+/g, "$1");
  return plainText(bare) || plainText(text) || text;
}

/** The steps that put a task back as it was: each a line as it is now, and what takes its place.
 *  A repeating task left two lines, its next time above the done one, so the extra one goes. */
export function undoSteps(line: number, now: string[], was: string): { line: number; lineText: string; lines: string[] }[] {
  if (!now.length) return [];
  const last = now.length - 1;
  const back = { line: line + last, lineText: now[last], lines: [was] };
  const extra = now.slice(0, last).map((l, i) => ({ line: line + i, lineText: l, lines: [] as string[] }));
  return [back, ...extra.reverse()];
}

/** The last change of words. They're saved as their box is left, which is often by tapping the task's
 *  next change, before the page has its new line. */
let saving: { was: TaskRef; now: Promise<TaskRef | null> } | null = null;

/** The task as its line is once its words are saved. */
export async function latest<T extends TaskRef>(t: T): Promise<T> {
  const s = saving;
  if (!s || s.was.path !== t.path || s.was.line !== t.line || s.was.lineText !== t.lineText) return t;
  return { ...t, ...(await s.now) };
}

function done(text: string, t: TaskRef, line: number, now: string[]) {
  const steps = undoSteps(line, now, t.lineText);
  if (now.length) follow(t, { line: line + now.length - 1, lineText: now[now.length - 1] });
  const run = async () => {
    saving = null;
    try {
      for (const s of steps) await api.taskReplace({ path: t.path, line: s.line, lineText: s.lineText }, s.lines, "Put back");
      if (now.length) follow({ ...t, lineText: now[now.length - 1] }, { line, lineText: t.lineText });
    } catch (e) {
      reportEditError(e);
    }
  };
  toast(text, steps.length ? { label: "Undo", run: () => void run() } : undefined, "ok");
}

export async function tick(was: TaskRef, to: boolean): Promise<boolean> {
  const t = await latest(was);
  try {
    const c = to ? inQuote(t.lineText, (l) => completion(l, moment(localToday(), "YYYY-MM-DD"))) : null;
    const r = await toggleTaskEdit(t, to);
    done(
      to ? (c && c.lines.length > 1 ? "Done. Its next time is on your list" : "Done") : "Not done",
      t,
      r.line,
      c ? c.lines : [r.lineText],
    );
    return true;
  } catch (e) {
    reportEditError(e);
    return false;
  }
}

const DATED: Record<TaskDateKind, [set: string, cleared: string]> = {
  due: ["Due", "No due date"],
  scheduled: ["Deferred to", "No longer deferred"],
  start: ["Starts", "No start date"],
  created: ["Created", "No created date"],
};

export async function setDate(was: TaskRow, kind: TaskDateKind, date: string | null) {
  const t = await latest(was);
  try {
    const r = await api.taskSetDate(t, kind, date);
    done(date ? `${DATED[kind][0]} ${fmtShortDate(date)}` : DATED[kind][1], t, r.line, [r.lineText]);
  } catch (e) {
    reportEditError(e);
  }
}

const SAID = { cancel: "Cancelled", reopen: "Open again", start: "In progress", waiting: "Waiting for someone" };

export async function change(was: TaskRow, how: keyof typeof SAID) {
  const t = await latest(was);
  try {
    const r = await changeTaskEdit(t, how);
    done(how === "waiting" && t.tags.includes("waiting-for") ? "No longer waiting for it" : SAID[how], t, r.line, [r.lineText]);
  } catch (e) {
    reportEditError(e);
  }
}

export async function setPriority(was: TaskRow, priority: PriorityName) {
  const t = await latest(was);
  try {
    const r = await changeTaskEdit(t, { priority });
    done(priority === "none" ? "No priority" : `${PRIORITY_LABEL[priority]} priority`, t, r.line, [r.lineText]);
  } catch (e) {
    reportEditError(e);
  }
}

export async function setEffort(was: TaskRow, effort: string | null) {
  const t = await latest(was);
  try {
    const r = await api.taskSetEffort(t, effort);
    done(effort ? `Takes ${fmtEffort(effortMinutes(effort) ?? 0)}` : "No effort", t, r.line, [r.lineText]);
  } catch (e) {
    reportEditError(e);
  }
}

/** Takes the task out of its note. Undo puts it back between the lines it was between. */
export async function remove(was: TaskRow) {
  const t = await latest(was);
  const at = { path: t.path, line: t.line, lineText: t.lineText };
  try {
    const around = await invoke("task_around", at);
    const r = await changeTaskEdit(t, "delete");
    chosenTask.set(null);
    toast(
      "Deleted",
      { label: "Undo", run: () => void invoke("task_put_back", { ...at, line: r.line, around }).catch(reportEditError) },
      "ok",
    );
  } catch (e) {
    reportEditError(e);
  }
}

/** Changes a task's words; its dates and tags stay. Returns the task as it is then, or null when it
 *  couldn't be done. */
export function rename(t: TaskRef & { text: string }, to: string, said = "Renamed"): Promise<TaskRef | null> {
  const words = taskLabel(t.text);
  const line = retitled(t.lineText, words, to);
  if (!line || to.trim() === words) return Promise.resolve(t);
  const now = api
    .taskReplace(t, [line], "Renamed")
    .then((r) => {
      done(said, t, r.line, [line]);
      return { path: t.path, line: r.line, lineText: line };
    })
    .catch((e) => {
      reportEditError(e);
      return null;
    });
  saving = { was: t, now };
  return now;
}

export async function setProject(was: TaskRow, path: string | null) {
  const t = await latest(was);
  try {
    const r = await api.taskSetProject(t, path);
    done(path ? `In ${projectName(path)}` : "In no project", t, r.line, [r.lineText]);
  } catch (e) {
    reportEditError(e);
  }
}

export async function setContexts(was: TaskRow, contexts: string[]) {
  const t = await latest(was);
  try {
    const r = await api.taskSetContexts(t, contexts);
    done(contexts.length ? `Context ${contexts.map((c) => `@${c}`).join(" ")}` : "No context", t, r.line, [r.lineText]);
  } catch (e) {
    reportEditError(e);
  }
}

/** Says a task was made, with Undo to take it out again. */
export function added(text: string, t: TaskRef) {
  const run = () => api.taskReplace(t, [], "Took back").catch(reportEditError);
  toast(text, { label: "Undo", run: () => void run() }, "ok");
}
