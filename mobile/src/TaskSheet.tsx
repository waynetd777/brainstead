// Copyright © 2026 Wayne Davies. Free software under the GNU General Public License, version 3 or later.
// See LICENSE for the full text.
// SPDX-License-Identifier: GPL-3.0-or-later

import { useRef, useState } from "react";
import { TaskDateKind, TaskRow } from "../../src/api";
import { Icon } from "../../src/icons";
import { iconizeEmoji } from "../../src/md/fieldEmoji";
import { fmtShortDate, resolveDateWord } from "../../src/md/dates";
import { localToday } from "../../src/md/taskQuery";
import { taskLabel } from "../../src/md/TaskBlock";
import { fmtEffort } from "../../src/gtd";
import { openDoc } from "../../src/nav";
import { canRename, QUICK, wordLabel } from "../../src/TaskList";
import { Calendar } from "./Calendar";
import { ContextField, ProjectField } from "./Fields";
import { Sheet } from "./Sheet";
import { change, rename, setContexts, setProject, setDate, taskWords, tick } from "./tasks";

export function DateRow({
  label,
  kind,
  value,
  picking,
  onPicking,
  choose,
}: {
  label: string;
  kind: TaskDateKind;
  value: string | null;
  /** Its calendar is open. */
  picking: boolean;
  onPicking: (on: boolean) => void;
  choose: (d: string | null) => void;
}) {
  const today = localToday();
  const pick = useRef<HTMLButtonElement>(null);
  return (
    <div className="m-date" role="group" aria-label={label}>
      <div className="m-datehead">
        <b>{label}</b>
        <span>{value ? fmtShortDate(value) : "Not set"}</span>
        {value && (
          <button
            type="button"
            className="m-link"
            title={`Clear the ${kind === "due" ? "due" : "defer"} date`}
            onClick={() => choose(null)}
          >
            Clear
          </button>
        )}
      </div>
      <div className="m-chips">
        {QUICK[kind].map((word) => {
          const d = resolveDateWord(word, today);
          return d ? (
            <button
              type="button"
              key={word}
              className="m-chip"
              aria-pressed={d === value}
              title={fmtShortDate(d)}
              onClick={() => choose(d)}
            >
              {wordLabel(word)}
            </button>
          ) : null;
        })}
        <button
          type="button"
          className="m-chip"
          aria-expanded={picking}
          title={`Pick the ${kind === "due" ? "due" : "defer"} date from a calendar`}
          ref={pick}
          onClick={() => onPicking(!picking)}
        >
          <Icon name="calendar" size={15} />
          Pick…
        </button>
      </div>
      {picking && (
        <Calendar
          value={value}
          label={label}
          onPick={choose}
          onClose={() => {
            onPicking(false);
            pick.current?.focus();
          }}
        />
      )}
    </div>
  );
}

function Dates({ t, before }: { t: TaskRow; before?: () => void }) {
  const [picking, setPicking] = useState<TaskDateKind | null>(null);
  const row = (kind: TaskDateKind) => ({
    kind,
    picking: picking === kind,
    onPicking: (on: boolean) => setPicking(on ? kind : null),
    choose: choose(kind),
  });
  const choose = (kind: TaskDateKind) => (d: string | null) => {
    setPicking(null);
    before?.();
    void setDate(t, kind, d);
  };
  if (t.done || t.status === "-") return null;
  return (
    <div className="m-dates">
      <DateRow label="Due" value={t.due} {...row("due")} />
      <DateRow label="Defer until" value={t.scheduled} {...row("scheduled")} />
    </div>
  );
}

/** Its project and contexts. A task written in a project's own note is that project's, whatever it links. */
function Belongs({ t, before }: { t: TaskRow; before?: () => void }) {
  if (t.done || t.status === "-") return null;
  const mine = t.contexts ?? [];
  return (
    <>
      {t.project !== t.path && (
        <ProjectField
          value={t.project ?? ""}
          onPick={(p) => {
            if (p === (t.project ?? "")) return;
            before?.();
            void setProject(t, p || null);
          }}
        />
      )}
      <ContextField
        value={mine}
        onToggle={(c) => {
          before?.();
          void setContexts(t, mine.includes(c) ? mine.filter((x) => x !== c) : [...mine, c]);
        }}
      />
    </>
  );
}

const Effort = ({ t }: { t: TaskRow }) => (t.effortMin == null ? null : <p className="m-meta">Takes about {fmtEffort(t.effortMin)}</p>);

/** The task's words, and a box to change them in. */
function Words({ t, editing, onEnd }: { t: TaskRow; editing: boolean; onEnd: () => void }) {
  if (!editing) return <p className="m-tasktext">{iconizeEmoji(taskWords(t.text))}</p>;
  return (
    <form
      className="m-rename"
      onSubmit={(e) => {
        e.preventDefault();
        const to = String(new FormData(e.currentTarget).get("words"));
        onEnd();
        void rename(t, to);
      }}
    >
      <input
        name="words"
        aria-label="The task’s words"
        autoFocus
        enterKeyHint="done"
        defaultValue={taskLabel(t.text)}
        onKeyDown={(e) => {
          if (e.key !== "Escape") return;
          e.stopPropagation();
          onEnd();
        }}
      />
      <button type="submit" className="m-chip" title="Keep these words; its dates and tags stay">
        Save
      </button>
    </form>
  );
}

/** What else can be done to it: the desktop's own changes, the ones worth making away from it. */
function Actions({ t, before, onRename }: { t: TaskRow; before?: () => void; onRename: () => void }) {
  const waiting = t.tags.includes("waiting-for");
  const off = t.status === "-";
  const act = (how: "cancel" | "reopen" | "waiting") => () => {
    before?.();
    void change(t, how);
  };
  if (t.done && !off) return null;
  return (
    <div className="m-chips m-actions" role="group" aria-label="Actions">
      {!off && (
        <button
          type="button"
          className="m-chip"
          aria-pressed={waiting}
          title={waiting ? "Take it off the Waiting for list" : "Put it on the Waiting for list"}
          onClick={act("waiting")}
        >
          <Icon name="waiting" size={15} />
          Waiting for someone
        </button>
      )}
      {canRename(t) && (
        <button type="button" className="m-chip" title="Change the task’s words; its dates and tags stay" onClick={onRename}>
          <Icon name="pencil" size={15} />
          Rename
        </button>
      )}
      <button
        type="button"
        className="m-chip"
        title={off ? "Make the cancelled task open again" : "Mark it cancelled; it stays in its note"}
        onClick={act(off ? "reopen" : "cancel")}
      >
        <Icon name={off ? "refresh" : "cancelled"} size={15} />
        {off ? "Reopen" : "Cancel task"}
      </button>
    </div>
  );
}

/** The note it's in, opened at the task. */
function LivesIn({ t, before }: { t: TaskRow; before?: () => void }) {
  return (
    <div className="m-livesin">
      <b>Lives in</b>
      <button
        type="button"
        className="m-home"
        title="Open the note this task is in"
        onClick={() => {
          before?.();
          openDoc(t.path, { lines: [t.lineText] });
        }}
      >
        <Icon name="note" size={18} />
        <span>{t.title}</span>
        <Icon name="chevright" size={16} />
      </button>
    </div>
  );
}

function DoneButton({ t, before }: { t: TaskRow; before?: () => void }) {
  return (
    <button
      type="button"
      className="m-primary"
      title={t.done ? "Put this task back on your lists" : "Mark this task as done"}
      onClick={() => {
        before?.();
        void tick(t, !t.done);
      }}
    >
      {t.done ? "Not done" : "Done"}
    </button>
  );
}

/** One task on a phone: its whole text, its dates, and the note it's in. */
export function TaskSheet({ t, onClose }: { t: TaskRow; onClose: () => void }) {
  const [editing, setEditing] = useState(false);
  return (
    <Sheet label="Task" onClose={onClose}>
      <Words t={t} editing={editing} onEnd={onClose} />
      <Effort t={t} />
      <Dates t={t} before={onClose} />
      <Belongs t={t} before={onClose} />
      <Actions t={t} before={onClose} onRename={() => setEditing(true)} />
      <LivesIn t={t} before={onClose} />
      <DoneButton t={t} before={onClose} />
    </Sheet>
  );
}

/** The same beside the list on a tablet. Its note takes its place when opened. */
export function TaskPane({ t }: { t: TaskRow }) {
  /** The task whose words are being changed: another one chosen isn't. */
  const [editing, setEditing] = useState<string | null>(null);
  return (
    <div className="m-taskpane">
      <section className="m-taskhead" aria-label="Task">
        <div className="m-taskline">
          <Words key={t.lineText} t={t} editing={editing === t.lineText} onEnd={() => setEditing(null)} />
          <DoneButton t={t} />
        </div>
        <Effort t={t} />
        <Dates t={t} />
        <Belongs t={t} />
        <Actions t={t} onRename={() => setEditing(t.lineText)} />
        <LivesIn t={t} />
      </section>
    </div>
  );
}
