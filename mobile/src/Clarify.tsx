// Copyright © 2026 Wayne Davies. Free software under the GNU General Public License, version 3 or later.
// See LICENSE for the full text.
// SPDX-License-Identifier: GPL-3.0-or-later

// Clarifying an Inbox item: what a Scratchpad note, a waiting task or an initiative's action becomes.
// The choices, the task line and where it goes are the desktop's (src/Inbox.tsx); the phone sends each
// as one action, so the task is made and the item taken out together or not at all.

import { invoke } from "@tauri-apps/api/core";
import { useEffect, useRef, useState } from "react";
import { ActionEdit, api, InboxItem } from "../../src/api";
import { Icon } from "../../src/icons";
import { captureTitle, Clarified, startText, taskLine } from "../../src/Inbox";
import {
  actionTaskText,
  inboxChoices,
  inboxItemKind,
  inboxKey,
  rewordedLine,
  setAction,
  startWords,
  taskWent,
} from "../../src/inboxActions";
import { openDoc } from "../../src/nav";
import { useSearch } from "../../src/Search";
import { Store } from "../../src/store";
import { reportEditError, retitled } from "../../src/taskModel";
import { toast } from "../../src/Toast";
import { AreaField, ContextField, EffortField, ProjectField } from "./Fields";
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

/** Sends one, with Undo on its toast. */
async function decide(i: InboxItem, said: string, cmd: string, args: Record<string, unknown>): Promise<boolean> {
  const from = { kind: i.kind, path: i.path, line: i.line, expected: i.block ?? i.lineText };
  try {
    const was = await invoke<object>(cmd, { from, ...args });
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

const clarify = (i: InboxItem, to: Landing | null, said: string, more: { change?: ActionEdit; project?: NewProject } = {}) =>
  decide(i, said, "inbox_clarify", { to, label: said, ...more });

/** Keeps a capture in Sources, or moves it to the Trash: its file stays as it is either way. */
async function put(i: InboxItem, cmd: "inbox_keep" | "inbox_trash", said: string): Promise<boolean> {
  try {
    await invoke(cmd, { path: i.path });
    toast(said, { label: "Undo", run: () => void invoke(cmd, { path: i.path, back: true }).catch(reportEditError) }, "ok");
    return true;
  } catch (e) {
    reportEditError(e);
    return false;
  }
}

/** A capture's file, to read before deciding. One that isn't text stays on the computer. */
function CaptureFile({ i, onRead }: { i: InboxItem; onRead: () => void }) {
  const name = captureTitle(i.text);
  if (!/\.(md|txt)$/i.test(i.path))
    return (
      <>
        <h2 className="m-sheettitle">{name}</h2>
        <p className="m-hint">This file is only on your computer. Open it there to read it.</p>
      </>
    );
  return (
    <button type="button" className="m-home m-from" title="Read it in full" onClick={onRead}>
      <Icon name={inboxItemKind(i).icon} size={18} />
      <span>{name}</span>
      <Icon name="chevright" size={16} />
    </button>
  );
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
      <AreaField value={area} onChange={setArea} />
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

/** Where to file it: a note found by name or words, or a new one, as the desktop's File as reference. */
function ReferenceForm({
  busy,
  onFile,
  onBack,
}: {
  busy: boolean;
  onFile: (to: { path: string } | { title: string }, name: string) => void;
  onBack: () => void;
}) {
  const [q, setQ] = useState("");
  const found = useSearch(q, ["note", "wiki"], 8);
  const name = q.trim();
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        (document.activeElement as HTMLElement | null)?.blur();
      }}
    >
      <h2 className="m-sheettitle">File as reference</h2>
      <p className="m-hint">Adds it to the end of a note, or starts a new one.</p>
      <div className="m-search">
        <Icon name="search" size={18} />
        <input
          type="search"
          autoFocus
          aria-label="Find a note, or name a new one"
          placeholder="Find a note, or name a new one"
          enterKeyHint="search"
          autoCorrect="off"
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
      </div>
      <ul className="m-rows">
        {(name ? (found?.hits ?? []) : []).map((h) => (
          <li key={h.file.path}>
            <button
              type="button"
              className="m-hit"
              disabled={busy}
              title={`Add it at the end of ${h.file.title}`}
              onClick={() => onFile({ path: h.file.path }, h.file.title)}
            >
              <b>{h.file.title}</b>
              <small>{h.file.path}</small>
            </button>
          </li>
        ))}
        {name && (
          <li>
            <button
              type="button"
              className="m-hit"
              disabled={busy}
              title="Make a new note with this name, holding it"
              onClick={() => onFile({ title: name }, name)}
            >
              <b>New note “{name}”</b>
            </button>
          </li>
        )}
      </ul>
      <button type="button" className="m-link m-center" title="Go back without filing it" onClick={onBack}>
        Back
      </button>
    </form>
  );
}

/** What only the computer can do with a capture, as an assistant does it. */
const onComputer = (can: string[]) =>
  can.includes("meeting")
    ? "To make a meeting note from it or ingest it, use your computer."
    : can.includes("reply")
      ? "To draft a reply or ingest it into the wiki, use your computer."
      : can.includes("ingest")
        ? "To ingest it into the wiki, use your computer."
        : null;

function Choices({ i, onDone, onLeave }: { i: InboxItem; onDone: () => void; onLeave?: () => void }) {
  const capture = i.kind === "capture";
  const start = capture ? startText(i) : startWords(i);
  const wasDue = i.kind === "action" ? (i.action?.due ?? null) : (DUE.exec(i.text)?.[1] ?? null);
  const [text, setText] = useState(start);
  const [project, setProject] = useState("");
  const [context, setContext] = useState<string | null>(null);
  const [due, setDue] = useState(wasDue);
  const [effort, setEffort] = useState(i.kind === "task" ? (EFFORT.exec(i.text)?.[1] ?? null) : null);
  const [picking, setPicking] = useState(false);
  const [making, setMaking] = useState(false);
  const [filing, setFiling] = useState(false);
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
      if (edited && !capture && !settled.current) void saveWords(i, words);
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
    if (i.kind === "thought" || capture) return words;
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
  const remove = () =>
    run(() =>
      capture
        ? put(i, "inbox_trash", "Moved to the Trash")
        : clarify(i, null, "Deleted", i.kind === "action" ? { change: { status: "dropped" } } : {}),
    );

  const ready = !!words && !busy;
  // The sheet would cover the note.
  const read = () => {
    onLeave?.();
    openDoc(i.path);
  };
  const can = inboxChoices(i);
  const waitingFirst = can[0] === "waiting";
  // A transcript becomes a meeting note, on the computer, rather than a task.
  const tasks = can.includes("next");
  const next = () => make("Made a next action", "Next actions");
  const waiting = () => make("Waiting for someone", "Waiting for", "waiting-for");
  const kind = inboxItemKind(i);

  if (filing)
    return (
      <ReferenceForm
        busy={busy}
        onBack={() => setFiling(false)}
        onFile={(to, name) => {
          // A task's whole text, its dates with it, as the desktop files it.
          const text = i.kind === "task" ? rewordedLine(i, words).replace(CHECKBOX, "") : words;
          void run(() => decide(i, `Filed in ${name}`, "inbox_file", { ...to, text }));
        }}
      />
    );
  if (making)
    return (
      <ProjectForm
        start={capture ? captureTitle(i.text) : words.split("\n")[0]}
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
        {(i.kind === "thought" || capture) && i.stamp && <span>{i.stamp}</span>}
      </div>
      {capture && <CaptureFile i={i} onRead={read} />}
      {tasks && (
        <>
          <textarea
            className="m-words-box"
            aria-label="What to do, in your words"
            rows={Math.min(6, Math.max(2, Math.ceil(text.length / 34), text.split("\n").length))}
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
          {i.action && (
            <button type="button" className="m-home m-from" title="Open this action’s initiative" onClick={read}>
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
              waitingFirst
                ? "Make it a task on the Waiting for list"
                : plain
                  ? "Choose a project or a context first"
                  : "Make it a next action"
            }
            onClick={() => void (waitingFirst ? waiting() : next())}
          >
            {waitingFirst ? "Waiting for" : "Next action"}
          </button>
          {plain && <p className="m-hint">Choose a project or a context to make it a next action, or:</p>}
        </>
      )}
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
        {plain && tasks && (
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
        {!waitingFirst && can.includes("waiting") && (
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
        {can.includes("done") && (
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
        )}
        {can.includes("someday") && (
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
        )}
        {can.includes("reference") && (
          <button
            type="button"
            className="m-chip"
            disabled={capture ? busy : !ready}
            title={capture ? "Keep it in Sources, and out of the Inbox" : "Nothing to do, but worth keeping: add it to a note"}
            onClick={() => (capture ? void run(() => put(i, "inbox_keep", "Kept in Sources")) : setFiling(true))}
          >
            <Icon name={capture ? "source" : "note"} size={15} />
            {capture ? "Keep in Sources" : "File as reference"}
          </button>
        )}
        <button
          type="button"
          className="m-chip"
          disabled={busy}
          title={
            capture
              ? "Move its file to the Trash"
              : i.kind === "action"
                ? "Drop it: it stays on its initiative, marked dropped"
                : "Delete it from the Inbox"
          }
          onClick={() => void remove()}
        >
          <Icon name="trash" size={15} />
          {capture ? "Move to the Trash" : "Delete"}
        </button>
      </div>
      {capture && onComputer(can) && <p className="m-hint">{onComputer(can)}</p>}
    </>
  );
}

export const ClarifySheet = ({ i, onClose }: { i: InboxItem; onClose: () => void }) => (
  <Sheet label="Clarify" onClose={onClose}>
    <Choices i={i} onDone={onClose} onLeave={onClose} />
  </Sheet>
);

export const ClarifyPane = ({ i }: { i: InboxItem }) => (
  <div className="m-taskpane">
    <section className="m-taskhead" aria-label="Clarify">
      <Choices i={i} onDone={() => chosenItem.set(null)} />
    </section>
  </div>
);
