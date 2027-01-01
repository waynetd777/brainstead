// Copyright © 2026 Wayne Davies. Free software under the GNU General Public License, version 3 or later.
// See LICENSE for the full text.
// SPDX-License-Identifier: GPL-3.0-or-later

import { useState } from "react";
import { InboxItem, TaskRow } from "../../src/api";
import { useInbox } from "../../src/gtd";
import { Icon } from "../../src/icons";
import { bandOf, inboxRows, captureTitle } from "../../src/Inbox";
import { inboxItemKind } from "../../src/inboxActions";
import { iconizeEmoji } from "../../src/md/fieldEmoji";
import { localToday } from "../../src/md/taskQuery";
import { nav } from "../../src/nav";
import { useStore } from "../../src/store";
import { deferredPast, tasksFailed, todayRows, useAllTasks, View, viewRows, VIEWS } from "../../src/taskModel";
import { greeting } from "../../src/Today";
import { chosenItem, ClarifySheet, itemId } from "./Clarify";
import { useMedia, WIDE } from "./media";
import { TaskRows } from "./TaskRows";
import { taskWords } from "./tasks";

/** Said in place of the tasks when they can't be read. */
export function Failed() {
  const f = useStore(tasksFailed);
  return f ? <p className="m-empty">{f}</p> : null;
}

/** Today, as the desktop's screen groups it (src/Today.tsx). */
export function TodayPage() {
  const all = useAllTasks();
  const failed = useStore(tasksFailed);
  if (!all) return null;
  if (failed) return <Failed />;
  const today = localToday();
  const t = todayRows(all, today);
  const waiting = viewRows(
    all,
    VIEWS.find((v) => v.id === "waiting")!,
    today,
  ).filter((r) => !deferredPast(r, today));
  const bands: [string, TaskRow[]][] = [
    ["Overdue", t.overdue],
    ["Due today", t.due],
    ["Deferred until now", t.scheduled],
    ["Coming up this week", t.soon],
    ["Waiting for", waiting],
  ];
  const shown = bands.filter(([, r]) => r.length);
  return (
    <>
      <p className="m-hello">{greeting(new Date().getHours())}.</p>
      {shown.map(([name, rows]) => (
        <section key={name}>
          <h3 className="m-band">
            {name} <i>{rows.length}</i>
          </h3>
          <TaskRows rows={rows} />
        </section>
      ))}
      {!shown.length && <p className="m-empty">Nothing due, deferred or waiting. Next actions has the rest.</p>}
    </>
  );
}

/** Every list with how much is on it. */
export function ListsPage({ chosen }: { chosen?: string }) {
  const all = useAllTasks();
  const inbox = useInbox();
  const failed = useStore(tasksFailed);
  if (!all) return null;
  if (failed) return <Failed />;
  const today = localToday();
  return (
    <ul className="m-rows">
      {VIEWS.map((v) => (
        <li key={v.id}>
          <button
            type="button"
            className="m-list"
            aria-current={chosen === v.id || undefined}
            title={`Show ${v.label}`}
            onClick={() => nav.go({ screen: "tasks", q: v.id })}
          >
            <Icon name={v.icon} size={20} />
            <span>{v.label}</span>
            <i>{viewRows(all, v, today, inbox).length}</i>
            <Icon name="chevright" size={16} />
          </button>
        </li>
      ))}
    </ul>
  );
}

export const listName = (id: string) => VIEWS.find((v) => v.id === id)?.label ?? "Tasks";

export function ListPage({ id }: { id: string }) {
  const all = useAllTasks();
  const inbox = useInbox();
  const failed = useStore(tasksFailed);
  if (!all || !inbox) return null;
  if (failed) return <Failed />;
  const v: View = VIEWS.find((x) => x.id === id) ?? VIEWS[0];
  const rows = viewRows(all, v, localToday(), inbox);
  return rows.length ? <TaskRows rows={rows} /> : <p className="m-empty">Nothing here.</p>;
}

/** What's still to clarify, by the desktop's rule and in its bands (src/Inbox.tsx). Each opens
 *  its choices. */
export function InboxPage() {
  const [open, setOpen] = useState<InboxItem | null>(null);
  const wide = useMedia(WIDE);
  const chosen = useStore(chosenItem);
  const all = useAllTasks();
  const inbox = useInbox();
  const failed = useStore(tasksFailed);
  if (!all || !inbox) return null;
  if (failed) return <Failed />;
  const items = inboxRows(inbox);
  const show = (i: InboxItem) => (wide ? chosenItem.set(itemId(i)) : setOpen(i));
  const on = (i: InboxItem | undefined) => wide && !!i && itemId(i) === chosen;
  const ofTask = (t: TaskRow) => items.find((i) => i.kind === "task" && i.path === t.path && i.line === t.line);
  if (!items.length) return <p className="m-empty">The Inbox is empty.</p>;
  const bands = [...new Set(items.map(bandOf))].map((band) => {
    const here = items.filter((i) => bandOf(i) === band);
    return (
      <section key={band}>
        <h3 className="m-band">
          {band} <i>{here.length}</i>
        </h3>
        {here[0].kind === "task" ? (
          <TaskRows
            onOpen={(t) => {
              const i = ofTask(t);
              if (i) show(i);
            }}
            isChosen={(t) => on(ofTask(t))}
            rows={here.flatMap((i) => all.find((t) => t.path === i.path && t.line === i.line) ?? [])}
          />
        ) : (
          <ul className="m-rows">
            {here.map((i) => (
              <Item key={`${i.path}:${i.line}:${i.lineText}`} i={i} chosen={on(i)} onOpen={() => show(i)} />
            ))}
          </ul>
        )}
      </section>
    );
  });
  return (
    <>
      {bands}
      {open && !wide && <ClarifySheet i={open} onClose={() => setOpen(null)} />}
    </>
  );
}

function Item({ i, chosen, onOpen }: { i: InboxItem; chosen: boolean; onOpen: () => void }) {
  const act = i.kind === "action";
  if (i.kind === "capture")
    return (
      <li aria-current={chosen || undefined}>
        <button type="button" className="m-hit" title="Read it, and decide what this becomes" onClick={onOpen}>
          <b>{captureTitle(i.text)}</b>
          <small className="m-capture">
            <Icon name={inboxItemKind(i).icon} size={14} />
            {inboxItemKind(i).label}
            {i.stamp && ` · ${i.stamp}`}
          </small>
        </button>
      </li>
    );
  return (
    <li aria-current={chosen || undefined}>
      <button type="button" className={act ? "m-hit" : "m-thought"} title="Decide what this becomes" onClick={onOpen}>
        {act ? <b>{iconizeEmoji(taskWords(i.text))}</b> : <span>{iconizeEmoji(i.text)}</span>}
        <small>{act ? i.action?.initiative : i.stamp}</small>
      </button>
    </li>
  );
}
