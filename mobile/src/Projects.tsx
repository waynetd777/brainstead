// Copyright © 2026 Wayne Davies. Free software under the GNU General Public License, version 3 or later.
// See LICENSE for the full text.
// SPDX-License-Identifier: GPL-3.0-or-later

// Projects: the list by area, and one project's page. The order, the flags and which tasks are whose
// are the desktop's (src/gtd.ts). Making one from nothing stays there.

import { useState } from "react";
import { api, ProjectRow } from "../../src/api";
import { orderedProjects, projectFlag, projectTasks, STATUS_LABEL, useProjects } from "../../src/gtd";
import { Icon } from "../../src/icons";
import { iconizeEmoji } from "../../src/md/fieldEmoji";
import { prepareCapture } from "../../src/Capture";
import { nav, openDoc } from "../../src/nav";
import { Store, useStore } from "../../src/store";
import { reportEditError, tasksFailed, useAllTasks } from "../../src/taskModel";
import { Failed } from "./Lists";
import { Menu } from "./Menu";
import { ProjectSheet, Status, STATUSES } from "./ProjectSheet";
import { TaskRows } from "./TaskRows";
import { added } from "./tasks";

/** Which are listed; kept while moving about. */
const shownStatus = new Store<Status>("active");

/** The project a wide screen opens with: the first one listed. */
export const firstProject = (all: ProjectRow[] | null) => orderedProjects((all ?? []).filter((p) => p.status === "active"))[0]?.path;

export function ProjectsPage({ chosen }: { chosen?: string }) {
  const all = useProjects();
  const status = useStore(shownStatus);
  if (!all) return null;
  const rows = orderedProjects(all.filter((p) => p.status === status));
  const areas = [...new Set(rows.map((p) => p.area ?? ""))];
  return (
    <>
      <div className="m-listpick">
        <Menu
          label="Status"
          title="Choose which projects to list"
          choices={STATUSES.map((s) => ({
            id: s,
            label: `${STATUS_LABEL[s]} (${all.filter((p) => p.status === s).length})`,
            icon: "project",
          }))}
          value={status}
          onPick={(s) => shownStatus.set(s as Status)}
        />
      </div>
      {!rows.length && <p className="m-empty">No {STATUS_LABEL[status].toLowerCase()} projects.</p>}
      {areas.map((a) => (
        <section key={a}>
          {(a || areas.length > 1) && <h3 className="m-band">{a || "No area"}</h3>}
          <ul className="m-rows">
            {rows
              .filter((p) => (p.area ?? "") === a)
              .map((p) => (
                <li key={p.path} aria-current={p.path === chosen || undefined}>
                  <button
                    type="button"
                    className="m-hit"
                    title={`Open ${p.name}`}
                    onClick={() => nav.go({ screen: "projects", path: p.path })}
                  >
                    <b>{iconizeEmoji(p.name)}</b>
                    <Counts p={p} />
                  </button>
                </li>
              ))}
          </ul>
        </section>
      ))}
    </>
  );
}

function Counts({ p }: { p: ProjectRow }) {
  const flag = projectFlag(p);
  return (
    <span className="m-meta">
      {flag === "none" ? <span className="late">No next action</span> : <span>{p.next ? `${p.next} next` : "Nothing next"}</span>}
      {p.waiting > 0 && <span>{p.waiting} waiting</span>}
      {flag === "quiet" && <span>Quiet for two weeks</span>}
    </span>
  );
}

export function ProjectPage({ path }: { path: string }) {
  const all = useAllTasks();
  const projects = useProjects();
  const failed = useStore(tasksFailed);
  const [editing, setEditing] = useState(false);
  if (!all || !projects) return null;
  if (failed) return <Failed />;
  const p = projects.find((x) => x.path === path);
  if (!p) return <p className="m-empty">This project isn’t there any more.</p>;
  const t = projectTasks(all, path);
  return (
    <>
      <div className="m-about">
        {p.outcome && <p>{iconizeEmoji(p.outcome)}</p>}
        <span className="m-meta">
          <span>{STATUS_LABEL[p.status]}</span>
          {p.area && <span>{p.area}</span>}
          {projectFlag(p) === "quiet" && <span>Quiet for two weeks</span>}
        </span>
        <button type="button" className="m-chip m-editp" title="Change its name, outcome, area or status" onClick={() => setEditing(true)}>
          <Icon name="pencil" size={15} />
          Edit project
        </button>
      </div>
      {editing && <ProjectSheet p={p} tasks={t} onClose={() => setEditing(false)} />}
      <h3 className="m-band">
        Next actions <i>{t.next.length}</i>
      </h3>
      {t.next.length ? (
        <TaskRows rows={t.next} hideProject />
      ) : (
        <p className={`m-none ${projectFlag(p) === "none" ? "late" : ""}`}>Nothing to do next. What’s the next physical step?</p>
      )}
      <AddNext key={path} path={path} />
      {t.waiting.length > 0 && (
        <>
          <h3 className="m-band">
            Waiting for <i>{t.waiting.length}</i>
          </h3>
          <TaskRows rows={t.waiting} hideProject />
        </>
      )}
      {t.someday.length > 0 && (
        <>
          <h3 className="m-band">
            Someday / maybe <i>{t.someday.length}</i>
          </h3>
          <TaskRows rows={t.someday} hideProject />
        </>
      )}
      <div className="m-about">
        <button type="button" className="m-home" title="Open the project’s note" onClick={() => openDoc(path)}>
          <Icon name="note" size={18} />
          <span>Open the note</span>
          <Icon name="chevright" size={16} />
        </button>
      </div>
    </>
  );
}

function AddNext({ path }: { path: string }) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const ready = prepareCapture("task", text);
  return (
    <form
      className="m-addnext"
      onSubmit={(e) => {
        e.preventDefault();
        if (!ready || busy) return;
        setBusy(true);
        api
          .projectAddTask(path, ready)
          .then((r) => {
            setText("");
            added("Added to the project", { path, line: r.line, lineText: r.lineText });
          })
          .catch(reportEditError)
          .finally(() => setBusy(false));
      }}
    >
      <Icon name="plus" size={18} />
      <input
        aria-label="Add a next action"
        placeholder="Add a next action"
        enterKeyHint="done"
        value={text}
        onChange={(e) => setText(e.target.value)}
      />
      {ready && (
        <button type="submit" className="m-chip" disabled={busy} title="Add it to the project’s next actions">
          Add
        </button>
      )}
    </form>
  );
}
