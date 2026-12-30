// Copyright © 2026 Wayne Davies. Free software under the GNU General Public License, version 3 or later.
// See LICENSE for the full text.
// SPDX-License-Identifier: GPL-3.0-or-later

import { useState } from "react";
import { TaskRow } from "../../src/api";
import { fmtEffort, projectName } from "../../src/gtd";
import { Icon } from "../../src/icons";
import { iconizeEmoji } from "../../src/md/fieldEmoji";
import { fmtShortDate } from "../../src/md/dates";
import { localToday } from "../../src/md/taskQuery";
import { say } from "./channel";
import { useStore } from "../../src/store";
import { useMedia, WIDE } from "./media";
import { chosenTask, taskWords, tick } from "./tasks";

/** When a tick is seen before its row goes. */
const SEEN_MS = 350;

/** Tasks to tick. Tapped, one shows its details: beside the list on a tablet, in a sheet on a phone (App). */
export function TaskRows({
  rows,
  hideProject,
  onOpen,
  isChosen,
}: {
  rows: TaskRow[];
  /** They're on their project's own page. */
  hideProject?: boolean;
  onOpen?: (t: TaskRow) => void;
  isChosen?: (t: TaskRow) => boolean;
}) {
  const wide = useMedia(WIDE);
  const chosen = useStore(chosenTask);
  return (
    <>
      <ul className="m-rows">
        {rows.map((t) => (
          <Row
            key={`${t.path}:${t.line}:${t.lineText}`}
            t={t}
            hideProject={hideProject}
            chosen={isChosen ? isChosen(t) : wide && chosen?.path === t.path && chosen.lineText === t.lineText && chosen.line === t.line}
            onOpen={() => {
              say({ type: "target", target: { path: t.path, line: t.line, lineText: t.lineText, name: taskWords(t.text) } });
              if (onOpen) onOpen(t);
              else chosenTask.set({ path: t.path, line: t.line, lineText: t.lineText });
            }}
          />
        ))}
      </ul>
    </>
  );
}

/** The round checkbox of a task. `ticked` is while it's seen changing, before it's done. */
export function Tick({
  t,
  ticked,
  onTicked,
  before,
}: {
  t: TaskRow;
  ticked: boolean;
  onTicked: (on: boolean) => void;
  before?: () => void;
}) {
  const words = taskWords(t.text);
  const on = ticked ? !t.done : t.done;
  const flip = () => {
    if (ticked) return;
    onTicked(true);
    say({ type: "target", target: { path: t.path, line: t.line, lineText: t.lineText, name: words } });
    window.setTimeout(() => {
      before?.();
      void tick(t, !t.done).then((ok) => !ok && onTicked(false));
    }, SEEN_MS);
  };
  return (
    <button
      type="button"
      className="m-tick"
      role="checkbox"
      aria-checked={on}
      aria-label={words}
      title={on ? "Mark as not done" : "Mark as done"}
      onClick={flip}
    >
      <span>{on && <Icon name="check" size={14} />}</span>
    </button>
  );
}

function Row({ t, chosen, hideProject, onOpen }: { t: TaskRow; chosen: boolean; hideProject?: boolean; onOpen: () => void }) {
  const [ticked, setTicked] = useState(false);
  const words = taskWords(t.text);
  const today = localToday();
  const on = ticked ? !t.done : t.done;
  return (
    <li className={`m-row ${on ? "done" : ""}`} aria-current={chosen || undefined}>
      <Tick t={t} ticked={ticked} onTicked={setTicked} />
      <button type="button" className="m-rowbody" title="Show this task’s details" onClick={onOpen}>
        <span className="m-words">{iconizeEmoji(words)}</span>
        <span className="m-meta">
          {t.due && !t.done && (
            <span className={t.due < today ? "late" : t.due === today ? "now" : ""}>
              <Icon name="calendar" size={13} />
              {t.due === today ? "Today" : fmtShortDate(t.due)}
            </span>
          )}
          {t.scheduled && !t.done && t.scheduled > today && (
            <span>
              <Icon name="defer" size={13} />
              {fmtShortDate(t.scheduled)}
            </span>
          )}
          <Fields t={t} hideProject={hideProject} />
        </span>
      </button>
    </li>
  );
}

/** Its contexts, effort and project. */
function Fields({ t, hideProject }: { t: TaskRow; hideProject?: boolean }) {
  const project = t.project && t.project !== t.path ? projectName(t.project) : t.project ? projectName(t.path) : null;
  return (
    <>
      {t.contexts?.map((c) => (
        <span key={c}>@{c}</span>
      ))}
      {t.effortMin != null && <span>{fmtEffort(t.effortMin)}</span>}
      {project && !hideProject && <span className="m-project">{project}</span>}
    </>
  );
}
