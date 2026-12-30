// Copyright © 2026 Wayne Davies. Free software under the GNU General Public License, version 3 or later.
// See LICENSE for the full text.
// SPDX-License-Identifier: GPL-3.0-or-later

import { ProjectRow } from "../../src/api";
import { contextsInUse, orderedProjects, useProjects } from "../../src/gtd";
import { COMMON_CONTEXTS } from "../../src/TaskList";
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
      </div>
    </div>
  );
}
