// Copyright © 2026 Wayne Davies. Free software under the GNU General Public License, version 3 or later.
// See LICENSE for the full text.
// SPDX-License-Identifier: GPL-3.0-or-later

// Finding words in the note being read, with the desktop's matching and drawing (src/editor/find.ts).

import { RefObject, useEffect, useRef, useState } from "react";
import { clearView, paintView, rangesIn } from "../../src/editor/find";
import { Icon } from "../../src/icons";

/** A match in something folded (a callout, a system note) is unfolded to show it. */
function unfold(r: Range | undefined) {
  let d = r?.startContainer.parentElement?.closest<HTMLDetailsElement>("details:not([open])");
  while (d) {
    d.open = true;
    d = d.parentElement?.closest<HTMLDetailsElement>("details:not([open])");
  }
}

export function FindInNote({ page, onClose }: { page: RefObject<HTMLDivElement | null>; onClose: () => void }) {
  const [q, setQ] = useState("");
  const [found, setFound] = useState({ count: 0, at: 0 });
  const at = useRef(0);
  const box = useRef<HTMLInputElement>(null);
  const draw = useRef<(to: number, scroll: boolean) => void>(() => {});
  useEffect(() => {
    draw.current = (to, scroll) => {
      const note = page.current?.querySelector<HTMLElement>(".prose");
      const ranges = note ? rangesIn(note, q.trim()) : [];
      const n = ranges.length;
      // Past the last is the first again, and the other way.
      at.current = n ? ((((to - 1) % n) + n) % n) + 1 : 0;
      if (scroll) unfold(ranges[at.current - 1]);
      paintView(ranges, at.current, page.current, scroll);
      setFound({ count: n, at: at.current });
    };
    draw.current(1, true);
  }, [q, page]);
  // The note can change under the matches (a task ticked, a picture arriving, the tablet turned):
  // they're found and drawn again where they are now, without moving the page. A long note is still
  // arriving: the first match, when it comes, is gone to.
  useEffect(() => {
    const note = page.current?.querySelector(".prose");
    if (!note) return;
    let due = 0;
    const again = () => {
      cancelAnimationFrame(due);
      due = requestAnimationFrame(() => draw.current(at.current || 1, !at.current));
    };
    const size = new ResizeObserver(again);
    size.observe(note);
    const text = new MutationObserver(again);
    text.observe(note, { childList: true, characterData: true, subtree: true });
    return () => {
      cancelAnimationFrame(due);
      size.disconnect();
      text.disconnect();
      clearView();
    };
  }, [page]);
  useEffect(() => {
    box.current?.focus();
  }, []);
  const step = (d: 1 | -1) => draw.current(at.current + d, true);
  const none = !found.count;
  return (
    <div className="m-find" role="search">
      <Icon name="search" size={18} />
      <input
        ref={box}
        type="search"
        aria-label="Find in this note"
        placeholder="Find in this note"
        enterKeyHint="next"
        autoCapitalize="off"
        autoCorrect="off"
        value={q}
        onChange={(e) => setQ(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Escape") onClose();
          if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
          e.preventDefault();
          step(e.shiftKey ? -1 : 1);
        }}
      />
      <span role="status">{q.trim() ? (none ? "None" : `${found.at} of ${found.count}`) : ""}</span>
      <button type="button" className="m-icon" aria-label="Previous match" title="Previous match" disabled={none} onClick={() => step(-1)}>
        <Icon name="chevup" size={20} />
      </button>
      <button type="button" className="m-icon" aria-label="Next match" title="Next match" disabled={none} onClick={() => step(1)}>
        <Icon name="chevdown" size={20} />
      </button>
      <button type="button" className="m-icon" aria-label="Close find" title="Close find" onClick={onClose}>
        <Icon name="x" size={20} />
      </button>
    </div>
  );
}
