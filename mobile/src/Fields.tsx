// Copyright © 2026 Wayne Davies. Free software under the GNU General Public License, version 3 or later.
// See LICENSE for the full text.
// SPDX-License-Identifier: GPL-3.0-or-later

import { useState } from "react";
import { ProjectRow } from "../../src/api";
import { contextName, contextsInUse, effortMinutes, fmtEffort, orderedProjects, useProjects } from "../../src/gtd";
import { COMMON_CONTEXTS, EFFORTS } from "../../src/TaskList";
import { useAllTasks } from "../../src/taskModel";
import { projectName } from "../../src/gtd";
import { Menu } from "./Menu";

/** The project something belongs to, by its note's path ("" for none): one of the active ones. */
export function ProjectField({ value, onPick }: { value: string; onPick: (path: string) => void }) {
  const active = orderedProjects((useProjects() ?? []).filter((p: ProjectRow) => p.status === "active"));
  const choices = active.map((p) => ({ id: p.path, label: p.name, icon: "project" }));
  // One it's in already may be on hold or done.
  if (value && !choices.some((c) => c.id === value)) choices.unshift({ id: value, label: projectName(value), icon: "project" });
  return (
    <div className="m-field">
      <b>Project</b>
      <Menu
        inline
        label="Project"
        title="Choose the project it moves forward"
        choices={[{ id: "", label: "None", icon: "x" }, ...choices]}
        value={value}
        onPick={onPick}
      />
    </div>
  );
}

/** Where or how it can be done: its own, the ones used most, and the usual ones. */
export function ContextField({ value, onToggle }: { value: string[]; onToggle: (c: string) => void }) {
  const [typing, setTyping] = useState(false);
  const used = contextsInUse(useAllTasks() ?? []);
  return (
    <div className="m-field" role="group" aria-label="Context">
      <b>Context</b>
      <div className="m-chips">
        {[...new Set([...used.slice(0, 6), ...COMMON_CONTEXTS, ...value])].map((c) => (
          <button
            type="button"
            key={c}
            className="m-chip"
            aria-pressed={value.includes(c)}
            title={value.includes(c) ? `Take @${c} off` : `It can be done @${c}`}
            onClick={() => onToggle(c)}
          >
            @{c}
          </button>
        ))}
        {!typing && (
          <button type="button" className="m-chip" title="Type a new context to add" onClick={() => setTyping(true)}>
            Other…
          </button>
        )}
      </div>
      {typing && (
        <form
          className="m-rename"
          onSubmit={(e) => {
            e.preventDefault();
            const c = contextName(String(new FormData(e.currentTarget).get("context")));
            setTyping(false);
            if (c && !value.includes(c)) onToggle(c);
          }}
        >
          <input
            name="context"
            aria-label="New context"
            placeholder="New context"
            autoFocus
            autoCapitalize="none"
            enterKeyHint="done"
            onKeyDown={(e) => {
              if (e.key !== "Escape") return;
              e.stopPropagation();
              setTyping(false);
            }}
          />
          <button type="submit" className="m-chip" title="Add this context">
            Add
          </button>
        </form>
      )}
    </div>
  );
}

/** How long it takes. */
export function EffortField({ value, onPick }: { value: string | null; onPick: (e: string | null) => void }) {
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

/** A project's area: one already used, or another typed in. */
export function AreaField({ value, onChange }: { value: string; onChange: (a: string) => void }) {
  const areas = [...new Set((useProjects() ?? []).flatMap((p) => p.area || []))];
  return (
    <div className="m-field">
      <b>Area</b>
      {areas.length > 0 && (
        <div className="m-chips">
          {areas.map((a) => (
            <button
              type="button"
              key={a}
              className="m-chip"
              aria-pressed={a === value}
              title={a === value ? `Take it out of ${a}` : `Put it in ${a}`}
              onClick={() => onChange(a === value ? "" : a)}
            >
              {a}
            </button>
          ))}
        </div>
      )}
      <input className="m-input" aria-label="Area" placeholder="Or another area" value={value} onChange={(e) => onChange(e.target.value)} />
    </div>
  );
}
