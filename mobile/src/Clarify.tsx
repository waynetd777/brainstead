// Copyright © 2026 Wayne Davies. Free software under the GNU General Public License, version 3 or later.
// See LICENSE for the full text.
// SPDX-License-Identifier: GPL-3.0-or-later

// Clarifying an Inbox item: what a Scratchpad note, a waiting task or an initiative's action becomes.
// The choices, the task line and where it goes are the desktop's (src/Inbox.tsx); the phone sends each
// as one action, so the task is made and the item taken out together or not at all.

import { invoke } from "@tauri-apps/api/core";
import { useEffect, useRef, useState } from "react";
import { ActionEdit, api, InboxItem } from "../../src/api";
import { fmtEffort, effortMinutes, useProjects } from "../../src/gtd";
import { Icon } from "../../src/icons";
import { Clarified, taskLine } from "../../src/Inbox";
import { actionTaskText, inboxChoices, inboxItemKind, inboxKey, setAction, taskWent } from "../../src/inboxActions";
import { taskLabel } from "../../src/md/TaskBlock";
import { openDoc } from "../../src/nav";
import { Store } from "../../src/store";
import { EFFORTS } from "../../src/TaskList";
import { reportEditError, retitled } from "../../src/taskModel";
import { toast } from "../../src/Toast";
import { ContextField, ProjectField } from "./Fields";
import { Sheet } from "./Sheet";
import { DateRow } from "./TaskSheet";
import { rename, tick } from "./tasks";

/** The Inbox item shown beside the list on a tablet, by its key and words. */
export const chosenItem = new Store<string | null>(null);
export const itemId = (i: InboxItem) => `${inboxKey(i)}:${i.block ?? i.lineText}`;

interface Landing {
  path: string;
  /** Under Other on the To Do list, when null. */
  heading: string | null;
  line: string;
}

interface NewProject {
  name: string;
  area: string | null;
  outcome: string | null;
}

const TODO = "Me. To Do List.md";
const CHECKBOX = /^\s*[-*+]\s+\[.\]\s+/;
const DUE = /\s*📅\s*(\d{4}-\d{2}-\d{2})/u;
const EFFORT = /\s*[[(]effort::\s*([^\])]*?)\s*[\])]/i;

async function clarify(
  i: InboxItem,
  to: Landing | null,
  said: string,
  more: { change?: ActionEdit; project?: NewProject } = {},
): Promise<boolean> {
  const from = { kind: i.kind, path: i.path, line: i.line, expected: i.block ?? i.lineText };
  try {
    const was = await invoke<object>("inbox_clarify", { from, to, label: said, ...more });
    const undo = async () => {
      try {
        // A task's own line, so its dates and tags come back with it.
        const text = i.kind === "task" ? i.lineText.replace(CHECKBOX, "") : i.text;
        await invoke("inbox_unclarify", { ...was, text, stamp: i.stamp ?? "" });
      } catch (e) {
        reportEditError(e);
      }
    };
    toast(said, { label: "Undo", run: () => void undo() }, "ok");
    return true;
  } catch (e) {
    reportEditError(e);
    return false;
  }
}

/** The words its box starts with: a task's without its dates and tags, which stay on its line. */
function startWords(i: InboxItem): string {
  const words = taskLabel(i.text);
  return i.kind === "task" && retitled(i.lineText, words, words) ? words : i.text.trim();
}

/** Keeps changed words where the item is. */
async function saveWords(i: InboxItem, words: string) {
  if (i.kind === "task") return void (await rename(i, words, "Saved"));
  try {
    let back: () => Promise<unknown>;
    if (i.kind === "action") {
      const r = await setAction(i, { text: words });
      back = () => api.initiativeActionSet(i.path, r.line, r.lineText, { text: i.text });
    } else {
      const r = await invoke<{ line: number; block: string }>("inbox_rewrite", { line: i.line, expected: i.block, text: words });
      back = () => invoke("inbox_rewrite", { line: r.line, expected: r.block, text: i.text });
    }
    toast("Saved", { label: "Undo", run: () => void back().catch(reportEditError) }, "ok");
  } catch (e) {
    reportEditError(e);
  }
}

function EffortField({ value, onPick }: { value: string | null; onPick: (e: string | null) => void }) {
  return (
    <div className="m-field" role="group" aria-label="Effort">
      <b>Effort</b>
      <div className="m-chips">
        {[...new Set([...EFFORTS, ...(value ? [value] : [])])].map((e) => (
          <button
            type="button"
            key={e}
            className="m-chip"
            aria-pressed={e === value}
            title={e === value ? "Take the effort off" : "How long it takes"}
            onClick={() => onPick(e === value ? null : e)}
          >
            {fmtEffort(effortMinutes(e) ?? 0) || e}
          </button>
        ))}
      </div>
    </div>
  );
}

/** A project made from the item: what the desktop's New project asks. */
function ProjectForm({
  start,
  busy,
  onMake,
  onBack,
}: {
  start: string;
  busy: boolean;
  onMake: (p: NewProject) => void;
  onBack: () => void;
}) {
  const [name, setName] = useState(start);
  const [outcome, setOutcome] = useState("");
  const [area, setArea] = useState("");
  const areas = [...new Set((useProjects() ?? []).flatMap((p) => p.area || []))];
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (name.trim() && !busy) onMake({ name: name.trim(), area: area.trim() || null, outcome: outcome.trim() || null });
      }}
    >
      <h2 className="m-sheettitle">New project</h2>
      <label className="m-field">
        <b>Name</b>
        <input className="m-input" autoFocus value={name} onChange={(e) => setName(e.target.value)} />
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
      <div className="m-field">
        <b>Area</b>
        {areas.length > 0 && (
          <div className="m-chips">
            {areas.map((a) => (
              <button
                type="button"
                key={a}
                className="m-chip"
                aria-pressed={a === area}
                title={`Put it in ${a}`}
                onClick={() => setArea(a === area ? "" : a)}
              >
                {a}
              </button>
            ))}
          </div>
        )}
        <input className="m-input" aria-label="Area" placeholder="Or another area" value={area} onChange={(e) => setArea(e.target.value)} />
      </div>
      <button
        type="submit"
        className="m-primary"
        disabled={!name.trim() || busy}
        title="Make the project and take the item out of the Inbox"
      >
        Make project
      </button>
      <button type="button" className="m-link m-center" title="Go back without making a project" onClick={onBack}>
        Back
      </button>
    </form>
  );
}

function Choices({ i, onDone }: { i: InboxItem; onDone: () => void }) {
  const start = startWords(i);
  const wasDue = i.kind === "action" ? (i.action?.due ?? null) : (DUE.exec(i.text)?.[1] ?? null);
  const [text, setText] = useState(start);
  const [project, setProject] = useState("");
  const [context, setContext] = useState<string | null>(null);
  const [due, setDue] = useState(wasDue);
  const [effort, setEffort] = useState(i.kind === "task" ? (EFFORT.exec(i.text)?.[1] ?? null) : null);
  const [picking, setPicking] = useState(false);
  const [making, setMaking] = useState(false);
  const [busy, setBusy] = useState(false);
  // Only a Scratchpad note has lines.
  const words = i.kind === "thought" ? text.trim() : text.trim().replace(/\s*\n\s*/g, " ");
  const edited = !!words && words !== start;

  // Left without choosing (closed, another item, another screen), changed words are kept. Once a
  // choice is under way they go with it instead.
  const settled = useRef(false);
  const leave = useRef(() => {});
  useEffect(() => {
    leave.current = () => {
      if (edited && !settled.current) void saveWords(i, words);
    };
  });
  useEffect(() => () => leave.current(), []);

  const plain = !project && !context;
  const run = async (does: () => Promise<boolean>) => {
    if (busy) return;
    setBusy(true);
    settled.current = true;
    if (await does()) return onDone();
    settled.current = false;
    setBusy(false);
  };
  /** Its words as a task's: with a task's other fields, or an action's person and initiative. */
  const body = () => {
    if (i.kind === "action") return actionTaskText({ ...i, text: words });
    if (i.kind === "thought") return words;
    return (retitled(i.lineText, start, words) ?? words).replace(CHECKBOX, "").replace(DUE, "").replace(EFFORT, "");
  };
  const reworded = edited ? { text: words } : {};
  const make = (said: string, heading: string | null, tag?: Clarified["tag"]) =>
    run(() =>
      clarify(
        i,
        {
          path: project || TODO,
          heading: project ? (heading ?? "Next actions") : null,
          line: taskLine({ text: body(), project, context, effort, due, tag }),
        },
        said,
        i.kind === "action" ? { change: { ...reworded, task: taskWent(project || null) } } : {},
      ),
    );
  const toDo = () =>
    run(() =>
      clarify(
        i,
        { path: TODO, heading: "To Do", line: taskLine({ text: body(), effort, due }) },
        "Put on the To Do list",
        i.kind === "action" ? { change: { ...reworded, task: taskWent(null) } } : {},
      ),
    );
  const isDone = () =>
    run(async () => {
      if (i.kind === "action") return clarify(i, null, "Done, and out of the Inbox", { change: { ...reworded, status: "done" } });
      if (i.kind === "thought") return clarify(i, null, "Done, and out of the Inbox");
      const t = edited ? await rename(i, words) : i;
      return !!t && tick(t, true);
    });
  const remove = () => run(() => clarify(i, null, "Deleted", i.kind === "action" ? { change: { status: "dropped" } } : {}));

  const ready = !!words && !busy;
  const can = inboxChoices(i);
  const waitingFirst = can[0] === "waiting";
  const next = () => make("Made a next action", "Next actions");
  const waiting = () => make("Waiting for someone", "Waiting for", "waiting-for");
  const kind = inboxItemKind(i);

  if (making)
    return (
      <ProjectForm
        start={words.split("\n")[0]}
        busy={busy}
        onBack={() => setMaking(false)}
        onMake={(p) =>
          void run(() =>
            clarify(
              i,
              // A task goes in as its first next action, as on the desktop.
              i.kind === "task" ? { path: "", heading: "Next actions", line: taskLine({ text: body(), effort, due }) } : null,
              `Project ${p.name} made`,
              { project: p },
            ),
          )
        }
      />
    );
  return (
    <>
      <div className="m-kind">
        <Icon name={kind.icon} size={15} />
        {i.kind === "task" ? "Task to clarify" : kind.label}
        {i.kind === "thought" && i.stamp && <span>{i.stamp}</span>}
      </div>
      <textarea
        className="m-words-box"
        aria-label="What to do, in your words"
        rows={Math.min(6, Math.max(2, Math.ceil(text.length / 34), text.split("\n").length))}
        value={text}
        onChange={(e) => setText(e.target.value)}
      />
      {i.action && (
        <button type="button" className="m-home m-from" title="Open this action’s initiative" onClick={() => openDoc(i.path)}>
          <Icon name="note" size={18} />
          <span>{i.action.initiative}</span>
          <Icon name="chevright" size={16} />
        </button>
      )}
      <ProjectField value={project} onPick={setProject} />
      <ContextField value={context ? [context] : []} onToggle={(c) => setContext(context === c ? null : c)} />
      <DateRow
        label="Due"
        kind="due"
        value={due}
        picking={picking}
        onPicking={setPicking}
        choose={(d) => {
          setPicking(false);
          setDue(d);
        }}
      />
      <EffortField value={effort} onPick={setEffort} />
      <button
        type="button"
        className="m-primary"
        disabled={!ready || (plain && !waitingFirst)}
        title={
          waitingFirst ? "Make it a task on the Waiting for list" : plain ? "Choose a project or a context first" : "Make it a next action"
        }
        onClick={() => void (waitingFirst ? waiting() : next())}
      >
        {waitingFirst ? "Waiting for" : "Next action"}
      </button>
      {plain && <p className="m-hint">Choose a project or a context to make it a next action, or:</p>}
      <div className="m-chips m-actions" role="group" aria-label="Other choices">
        {waitingFirst && (
          <button
            type="button"
            className="m-chip"
            disabled={!ready || plain}
            title={plain ? "Choose a project or a context first" : "Make it a next action of yours"}
            onClick={() => void next()}
          >
            <Icon name="tasks" size={15} />
            Next action
          </button>
        )}
        {plain && (
          <button
            type="button"
            className="m-chip"
            disabled={!ready}
            title="Put it on the To Do list as it is, with nothing to fill in"
            onClick={() => void toDo()}
          >
            <Icon name="tasks" size={15} />
            To Do
          </button>
        )}
        {can.includes("project") && (
          <button
            type="button"
            className="m-chip"
            disabled={!ready}
            title="It takes more than one step: make a project of it"
            onClick={() => setMaking(true)}
          >
            <Icon name="project" size={15} />
            New project
          </button>
        )}
        {!waitingFirst && (
          <button
            type="button"
            className="m-chip"
            disabled={!ready}
            title="Make it a task on the Waiting for list"
            onClick={() => void waiting()}
          >
            <Icon name="waiting" size={15} />
            Waiting for
          </button>
        )}
        <button
          type="button"
          className="m-chip"
          disabled={!ready}
          title="Park it on the Someday / maybe list"
          onClick={() => void make("Moved to Someday / maybe", "Next actions", "someday-maybe")}
        >
          <Icon name="someday" size={15} />
          Someday / maybe
        </button>
        <button
          type="button"
          className="m-chip"
          disabled={busy}
          title="It’s done, or takes two minutes: take it out of the Inbox"
          onClick={() => void isDone()}
        >
          <Icon name="check" size={15} />
          Done
        </button>
        <button
          type="button"
          className="m-chip"
          disabled={busy}
          title={i.kind === "action" ? "Drop it: it stays on its initiative, marked dropped" : "Delete it from the Inbox"}
          onClick={() => void remove()}
        >
          <Icon name="trash" size={15} />
          Delete
        </button>
      </div>
    </>
  );
}

export const ClarifySheet = ({ i, onClose }: { i: InboxItem; onClose: () => void }) => (
  <Sheet label="Clarify" onClose={onClose}>
    <Choices i={i} onDone={onClose} />
  </Sheet>
);

export const ClarifyPane = ({ i }: { i: InboxItem }) => (
  <div className="m-taskpane">
    <section className="m-taskhead" aria-label="Clarify">
      <Choices i={i} onDone={() => chosenItem.set(null)} />
    </section>
  </div>
);
