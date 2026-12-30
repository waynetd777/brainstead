// Copyright © 2026 Wayne Davies. Free software under the GNU General Public License, version 3 or later.
// See LICENSE for the full text.
// SPDX-License-Identifier: GPL-3.0-or-later

import { useEffect, useRef, useState } from "react";
import { TaskDateKind, TaskRow } from "../../src/api";
import { Icon } from "../../src/icons";
import { iconizeEmoji } from "../../src/md/fieldEmoji";
import { fmtShortDate, resolveDateWord } from "../../src/md/dates";
import { localToday } from "../../src/md/taskQuery";
import { taskLabel } from "../../src/md/TaskBlock";
import { effortMinutes } from "../../src/gtd";
import { openDoc } from "../../src/nav";
import { canRename, EFFORTS, PRIORITY_CHOICES, priorityOf, QUICK, wordLabel } from "../../src/TaskList";
import { Calendar } from "./Calendar";
import { ContextField, EffortField, ProjectField } from "./Fields";
import { Sheet } from "./Sheet";
import { Tick } from "./TaskRows";
import { change, latest, remove, rename, setContexts, setDate, setEffort, setPriority, setProject, taskWords } from "./tasks";

const NAME: Record<TaskDateKind, string> = { due: "due", scheduled: "defer", start: "start", created: "created" };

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
          <button type="button" className="m-link" title={`Clear the ${NAME[kind]} date`} onClick={() => choose(null)}>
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
          title={`Pick the ${NAME[kind]} date from a calendar`}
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

function Dates({ t }: { t: TaskRow }) {
  const [more, setMore] = useState(false);
  const [picking, setPicking] = useState<TaskDateKind | null>(null);
  const row = (kind: TaskDateKind) => ({
    kind,
    picking: picking === kind,
    onPicking: (on: boolean) => setPicking(on ? kind : null),
    choose: choose(kind),
  });
  const choose = (kind: TaskDateKind) => (d: string | null) => {
    setPicking(null);
    void setDate(t, kind, d);
  };
  if (t.done || t.status === "-") return null;
  return (
    <div className="m-dates">
      <DateRow label="Due" value={t.due} {...row("due")} />
      <DateRow label="Defer until" value={t.scheduled} {...row("scheduled")} />
      {more ? (
        <>
          <DateRow label="Start" value={t.start} {...row("start")} />
          <DateRow label="Created" value={t.created} {...row("created")} />
        </>
      ) : (
        <button type="button" className="m-link m-more" title="The start and created dates too" onClick={() => setMore(true)}>
          More dates…
        </button>
      )}
    </div>
  );
}

/** Its priority, effort, project and contexts. A task written in a project's own note is that project's, whatever it links. */
function Details({ t }: { t: TaskRow }) {
  if (t.done || t.status === "-") return null;
  const mine = t.contexts ?? [];
  return (
    <>
      <div className="m-field" role="group" aria-label="Priority">
        <b>Priority</b>
        <div className="m-chips">
          {PRIORITY_CHOICES.map(([p, label]) => (
            <button
              type="button"
              key={p}
              className="m-chip"
              aria-pressed={priorityOf(t) === p}
              title={p === "none" ? "Take the priority off" : `Set the priority to ${label.toLowerCase()}`}
              onClick={() => priorityOf(t) !== p && void setPriority(t, p)}
            >
              {label}
            </button>
          ))}
        </div>
      </div>
      {t.project !== t.path && (
        <ProjectField
          value={t.project ?? ""}
          onPick={(p) => {
            if (p === (t.project ?? "")) return;
            void setProject(t, p || null);
          }}
        />
      )}
      <EffortField value={effortOf(t.effortMin)} onPick={(e) => void setEffort(t, e)} />
      <ContextField
        value={mine}
        onToggle={(c) => {
          void setContexts(t, mine.includes(c) ? mine.filter((x) => x !== c) : [...mine, c]);
        }}
      />
    </>
  );
}

/** Its effort as the chips have it. */
const effortOf = (min?: number | null) => (min == null ? null : (EFFORTS.find((e) => effortMinutes(e) === min) ?? `${min}m`));

/** As tall as what's in it. */
const grow = (box: HTMLTextAreaElement | null) => {
  if (!box) return;
  box.style.height = "auto";
  box.style.height = `${box.scrollHeight + box.offsetHeight - box.clientHeight}px`;
};

/** The task's words; tapped, a box to change them in. Leaving it, or Enter, keeps them; Escape doesn't. */
function Words({ t }: { t: TaskRow }) {
  const [editing, setEditing] = useState(false);
  const [height, setHeight] = useState<number>();
  /** What's typed, until it's kept or dropped. */
  const typed = useRef<string | null>(null);
  const keep = () => {
    const to = typed.current?.replace(/\s*[\r\n]+\s*/g, " ").trim();
    typed.current = null;
    if (to) void rename(t, to, "Saved");
  };
  const leave = useRef(keep);
  useEffect(() => {
    leave.current = keep;
  });
  useEffect(() => () => leave.current(), []);
  const words = iconizeEmoji(taskWords(t.text));
  if (!canRename(t)) return <p className="m-tasktext">{words}</p>;
  if (!editing)
    return (
      <button
        type="button"
        className="m-tasktext m-edit"
        style={{ minHeight: height }}
        title="Change the task’s words; its dates and tags stay"
        onClick={() => setEditing(true)}
      >
        {words}
        <Icon name="pencil" size={15} />
      </button>
    );
  const end = (box: HTMLTextAreaElement) => {
    // What's below stays put until the tap that left the box is over, or it would miss.
    setHeight(box.offsetHeight);
    window.setTimeout(() => setHeight(undefined), 500);
    setEditing(false);
  };
  return (
    <textarea
      className="m-tasktext m-editbox"
      aria-label="The task’s words"
      autoFocus
      rows={1}
      enterKeyHint="done"
      defaultValue={taskLabel(t.text)}
      ref={grow}
      onFocus={(e) => e.currentTarget.setSelectionRange(e.currentTarget.value.length, e.currentTarget.value.length)}
      onInput={(e) => {
        typed.current = e.currentTarget.value;
        grow(e.currentTarget);
      }}
      onBlur={(e) => {
        keep();
        end(e.currentTarget);
      }}
      onKeyDown={(e) => {
        // A task is one line, so Enter ends it.
        if (e.key === "Enter" && !e.nativeEvent.isComposing) {
          e.preventDefault();
          e.currentTarget.blur();
        }
        if (e.key !== "Escape") return;
        e.stopPropagation();
        typed.current = null;
        e.currentTarget.blur();
      }}
    />
  );
}

/** Its checkbox and its words, on a phone, where the sheet covers the list. */
function Head({ t, before }: { t: TaskRow; before: () => void }) {
  const [ticked, setTicked] = useState(false);
  return (
    <div className={`m-taskline ${ticked !== t.done ? "done" : ""}`}>
      <Tick t={t} ticked={ticked} onTicked={setTicked} before={before} />
      <Words t={t} />
    </div>
  );
}

/** What else can be done to it: the desktop's own changes, but Update…, which needs an assistant. */
function Actions({ t }: { t: TaskRow }) {
  const waiting = t.tags.includes("waiting-for");
  const off = t.status === "-";
  const going = t.status === "/";
  const act = (how: "cancel" | "reopen" | "start" | "waiting") => () => void change(t, how);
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
      {!off && (
        <button
          type="button"
          className="m-chip"
          aria-pressed={going}
          title={going ? "Back to to-do: it isn’t in progress" : "Mark it in progress"}
          onClick={act(going ? "reopen" : "start")}
        >
          <Icon name="play" size={15} />
          In progress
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
      <button type="button" className="m-chip" title="Take it out of its note; Undo puts it back" onClick={() => void remove(t)}>
        <Icon name="trash" size={15} />
        Delete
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
          void latest(t).then((now) => openDoc(t.path, { lines: [now.lineText] }));
        }}
      >
        <Icon name="note" size={18} />
        <span>{t.title}</span>
        <Icon name="chevright" size={16} />
      </button>
    </div>
  );
}

/** One task on a phone: all of it, to change. It stays open until it's done with. */
export function TaskSheet({ t, onClose }: { t: TaskRow; onClose: () => void }) {
  return (
    <Sheet label="Task" onClose={onClose}>
      <Head t={t} before={onClose} />
      <Dates t={t} />
      <Details t={t} />
      <Actions t={t} />
      <LivesIn t={t} before={onClose} />
    </Sheet>
  );
}

/** The same beside the list on a tablet, which has its checkbox. Its note takes its place when opened. */
export function TaskPane({ t }: { t: TaskRow }) {
  return (
    <div className="m-taskpane">
      <section className="m-taskhead" aria-label="Task">
        <div className="m-taskline">
          <Words t={t} />
        </div>
        <Dates t={t} />
        <Details t={t} />
        <Actions t={t} />
        <LivesIn t={t} />
      </section>
    </div>
  );
}
