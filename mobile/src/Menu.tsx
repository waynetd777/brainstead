// Copyright © 2026 Wayne Davies. Free software under the GNU General Public License, version 3 or later.
// See LICENSE for the full text.
// SPDX-License-Identifier: GPL-3.0-or-later

import { useEffect, useRef, useState } from "react";
import { Icon } from "../../src/icons";

export interface Choice {
  id: string;
  label: string;
  icon: string;
}

/** A button that opens a list to choose one from. `inline` opens it in the page's flow, for a panel
 *  that scrolls; otherwise it lies over what's below. */
export function Menu({
  label,
  title,
  choices,
  value,
  inline,
  onPick,
}: {
  label: string;
  title: string;
  choices: Choice[];
  value: string;
  inline?: boolean;
  onPick: (id: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const now = choices.find((c) => c.id === value) ?? choices[0];
  useEffect(() => {
    if (!open) return;
    box.current?.querySelector<HTMLElement>('[aria-checked="true"]')?.focus();
    const away = (e: PointerEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    document.addEventListener("pointerdown", away);
    return () => document.removeEventListener("pointerdown", away);
  }, [open]);
  const close = () => {
    setOpen(false);
    button.current?.focus();
  };
  return (
    <div
      className="m-pickbox"
      ref={box}
      // Safari gives a pressed button's focus to what's round it: here, not the sheet, or the press
      // would count as leaving and close the menu before the choice is made.
      tabIndex={-1}
      onBlur={(e) => e.relatedTarget && !e.currentTarget.contains(e.relatedTarget) && setOpen(false)}
      onKeyDown={(e) => {
        if (e.key === "Escape" && open) {
          e.stopPropagation();
          close();
        }
        const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
        if (!step) return;
        e.preventDefault();
        if (!open) return setOpen(true);
        const all = [...box.current!.querySelectorAll<HTMLElement>('[role="menuitemradio"]')];
        const i = all.indexOf(document.activeElement as HTMLElement);
        all[(i + step + all.length) % all.length].focus();
      }}
    >
      <button
        type="button"
        ref={button}
        className="m-listbtn"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`${label}: ${now.label}`}
        title={title}
        onClick={() => setOpen(!open)}
      >
        <Icon name={now.icon} size={18} />
        <span>{now.label}</span>
        <Icon name="chevdown" size={16} />
      </button>
      {open && (
        <div className={`m-menu ${inline ? "inline" : ""}`} role="menu" aria-label={label}>
          {choices.map((c) => (
            <button
              type="button"
              key={c.id}
              role="menuitemradio"
              aria-checked={c.id === now.id}
              title={c.label}
              onClick={() => {
                close();
                onPick(c.id);
              }}
            >
              <Icon name={c.icon} size={18} />
              <span>{c.label}</span>
              {c.id === now.id && <Icon name="check" size={16} />}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
