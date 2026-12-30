// Copyright © 2026 Wayne Davies. Free software under the GNU General Public License, version 3 or later.
// See LICENSE for the full text.
// SPDX-License-Identifier: GPL-3.0-or-later

import { useEffect, useRef, useState } from "react";
import { addDays, addMonths, fmtLongDate, monthGrid } from "../../src/DatePicker";
import { Icon } from "../../src/icons";
import { localToday } from "../../src/md/taskQuery";

const WEEKDAYS = ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"];
const KEYS: Record<string, (d: string) => string> = {
  ArrowLeft: (d) => addDays(d, -1),
  ArrowRight: (d) => addDays(d, 1),
  ArrowUp: (d) => addDays(d, -7),
  ArrowDown: (d) => addDays(d, 7),
  PageUp: (d) => addMonths(d, -1),
  PageDown: (d) => addMonths(d, 1),
};
const monthName = (d: string) =>
  new Date(+d.slice(0, 4), +d.slice(5, 7) - 1, 1).toLocaleDateString("en-GB", { month: "long", year: "numeric" });

/** A month to pick a day from: the desktop's (src/DatePicker.tsx), sized for a finger. */
export function Calendar({
  value,
  label,
  onPick,
  onClose,
}: {
  value: string | null;
  label: string;
  onPick: (d: string) => void;
  onClose: () => void;
}) {
  const today = localToday();
  /** The day the keys are on; its month is the one shown. */
  const [at, setAt] = useState(value ?? today);
  const box = useRef<HTMLDivElement>(null);
  const focus = useRef(true);
  useEffect(() => {
    if (!focus.current) return;
    focus.current = false;
    const day = box.current?.querySelector<HTMLElement>('[tabindex="0"]');
    day?.focus({ preventScroll: true });
    box.current?.scrollIntoView({ block: "nearest" });
  }, [at]);
  const days = monthGrid(at);
  return (
    <div
      className="m-cal"
      ref={box}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.stopPropagation();
          onClose();
        }
      }}
    >
      <div className="m-calhead">
        <b aria-live="polite">{monthName(at)}</b>
        <button
          type="button"
          className="m-icon"
          aria-label="Previous month"
          title="Previous month"
          onClick={() => setAt(addMonths(at, -1))}
        >
          <Icon name="back" size={20} />
        </button>
        <button type="button" className="m-icon" aria-label="Next month" title="Next month" onClick={() => setAt(addMonths(at, 1))}>
          <Icon name="chevright" size={20} />
        </button>
      </div>
      <div
        role="grid"
        aria-label={`${label}: ${monthName(at)}`}
        onKeyDown={(e) => {
          const move = KEYS[e.key];
          if (!move) return;
          e.preventDefault();
          focus.current = true;
          setAt(move(at));
        }}
      >
        <div role="row" className="m-calweek">
          {WEEKDAYS.map((w) => (
            <span role="columnheader" key={w}>
              {w}
            </span>
          ))}
        </div>
        {[0, 7, 14, 21, 28, 35].map((i) => (
          <div role="row" className="m-calweek" key={i}>
            {days.slice(i, i + 7).map((d) => (
              <button
                type="button"
                role="gridcell"
                key={d}
                className={d.slice(0, 7) === at.slice(0, 7) ? undefined : "out"}
                tabIndex={d === at ? 0 : -1}
                aria-selected={d === value}
                aria-current={d === today ? "date" : undefined}
                aria-label={fmtLongDate(d)}
                title={fmtLongDate(d)}
                onClick={() => onPick(d)}
              >
                {+d.slice(8)}
              </button>
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}
