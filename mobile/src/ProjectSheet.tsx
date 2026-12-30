// Copyright © 2026 Wayne Davies. Free software under the GNU General Public License, version 3 or later.
// See LICENSE for the full text.
// SPDX-License-Identifier: GPL-3.0-or-later

// A project's details, to change: what the desktop's project page changes, each change sent by itself.

import { invoke } from "@tauri-apps/api/core";
import { useState } from "react";
import { api, ProjectRow } from "../../src/api";
import { projectTasks, STATUS_LABEL } from "../../src/gtd";
import { Icon } from "../../src/icons";
import { nav, place } from "../../src/nav";
import { parseName, renamedPath } from "../../src/notes/filename";
import { reportEditError } from "../../src/taskModel";
import { toast } from "../../src/Toast";
import { AreaField } from "./Fields";
import { Sheet } from "./Sheet";

export type Status = ProjectRow["status"];
export const STATUSES: Status[] = ["active", "on-hold", "someday", "done"];

interface Change {
  key: "status" | "area" | "outcome";
  to: string | null;
  was: string | null;
}

/** Renames the project's note, with the links to it, and stays on its page. */
async function rename(from: string, to: string) {
  await invoke("project_rename", { path: from, to });
  const at = place.get().place;
  if (at.screen === "projects" && at.path === from) nav.replace({ ...at, path: to });
}

/** Makes the changes, the name last, with one Undo for them all. */
async function save(path: string, changes: Change[], to: string) {
  const made: Change[] = [];
  let now = path;
  const undo = async () => {
    try {
      if (now !== path) await rename(now, path);
      for (const c of made) await api.projectSet(path, c.key, c.was);
    } catch (e) {
      reportEditError(e);
    }
  };
  try {
    for (const c of changes) {
      await api.projectSet(path, c.key, c.to);
      made.push(c);
    }
    if (to !== path) {
      await rename(path, to);
      now = to;
    }
    toast("Project changed", { label: "Undo", run: () => void undo() }, "ok");
  } catch (e) {
    reportEditError(e);
  }
}

async function toTrash(p: ProjectRow) {
  try {
    await invoke("project_trash", { path: p.path });
    nav.replace({ screen: "projects" });
    toast(
      `${p.name} is in the Trash`,
      { label: "Undo", run: () => void invoke("project_restore", { path: p.path }).catch(reportEditError) },
      "ok",
    );
  } catch (e) {
    reportEditError(e);
  }
}

const plural = (n: number) => `${n} task${n === 1 ? "" : "s"}`;

export function ProjectSheet({ p, tasks, onClose }: { p: ProjectRow; tasks: ReturnType<typeof projectTasks>; onClose: () => void }) {
  const [name, setName] = useState(p.name);
  const [outcome, setOutcome] = useState(p.outcome ?? "");
  const [area, setArea] = useState(p.area ?? "");
  const [status, setStatus] = useState<Status>(p.status);
  const [deleting, setDeleting] = useState(false);

  if (deleting) {
    const all = [...tasks.next, ...tasks.waiting, ...tasks.someday, ...tasks.done];
    const inNote = all.filter((t) => t.path === p.path).length;
    const elsewhere = all.length - inNote;
    return (
      <Sheet label="Move the project to the Trash" onClose={onClose}>
        <h2 className="m-sheettitle">Move “{p.name}” to the Trash?</h2>
        <p>
          Its note goes{inNote ? `, with the ${plural(inNote)} written in it` : ""}.
          {elsewhere > 0 &&
            ` ${plural(elsewhere)} in other notes stay${elsewhere === 1 ? "s" : ""} where ${elsewhere === 1 ? "it is" : "they are"}.`}
        </p>
        <button
          type="button"
          className="m-primary"
          title="Move it to the Trash; Undo brings it back"
          onClick={() => {
            onClose();
            void toTrash(p);
          }}
        >
          Move to the Trash
        </button>
        <button type="button" className="m-link m-center" title="Keep the project" onClick={() => setDeleting(false)}>
          Back
        </button>
      </Sheet>
    );
  }

  const named = parseName(p.path);
  const to =
    (name.trim() !== p.name && renamedPath(p.path, { type: named.type ?? "", title: name.trim(), date: named.date ?? "" })) || p.path;
  const changes = (
    [
      { key: "outcome", to: outcome.trim() || null, was: p.outcome },
      { key: "area", to: area.trim() || null, was: p.area },
      { key: "status", to: status, was: p.status },
    ] as Change[]
  ).filter((c) => c.to !== c.was);
  const ready = !!name.trim() && (changes.length > 0 || to !== p.path);
  return (
    <Sheet label="Edit project" onClose={onClose}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!ready) return;
          onClose();
          void save(p.path, changes, to);
        }}
      >
        <h2 className="m-sheettitle">Edit project</h2>
        <label className="m-field">
          <b>Name</b>
          <input className="m-input" value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        <label className="m-field">
          <b>Done looks like</b>
          <input
            className="m-input"
            placeholder="What’s true when it’s finished"
            value={outcome}
            onChange={(e) => setOutcome(e.target.value)}
          />
        </label>
        <div className="m-field" role="group" aria-label="Status">
          <b>Status</b>
          <div className="m-chips">
            {STATUSES.map((s) => (
              <button
                type="button"
                key={s}
                className="m-chip"
                aria-pressed={s === status}
                title={`Make it ${STATUS_LABEL[s].toLowerCase()}`}
                onClick={() => setStatus(s)}
              >
                {STATUS_LABEL[s]}
              </button>
            ))}
          </div>
        </div>
        <AreaField value={area} onChange={setArea} />
        <button type="submit" className="m-primary" disabled={!ready} title="Save the changes; links to the project follow a new name">
          Save
        </button>
      </form>
      <button
        type="button"
        className="m-link m-center"
        title="Move the project’s note to the Trash, after asking first"
        onClick={() => setDeleting(true)}
      >
        <Icon name="trash" size={15} /> Move to the Trash
      </button>
    </Sheet>
  );
}
