// Copyright © 2026 Wayne Davies. Free software under the GNU General Public License, version 3 or later.
// See LICENSE for the full text.
// SPDX-License-Identifier: GPL-3.0-or-later

import { ReactNode, useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { Icon } from "../../src/icons";

/** A panel up from the bottom of the phone (a dialog in the middle of a tablet). It takes the
 *  keyboard's focus and gives it back; Its ×, Escape, or a tap outside, closes it. It's drawn over the
 *  whole app, wherever it's opened from: each pane stacks by itself, so in one it'd be under the rest. */
export function Sheet({ label, onClose, children }: { label: string; onClose: () => void; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  useEffect(() => {
    close.current = onClose;
  });
  useEffect(() => {
    const was = document.activeElement as HTMLElement | null;
    if (!box.current!.contains(was)) box.current!.focus();
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") close.current();
      if (e.key !== "Tab") return;
      const all = [...box.current!.querySelectorAll<HTMLElement>("button:not(:disabled), input, textarea, a[href]")];
      const at = all.indexOf(document.activeElement as HTMLElement);
      if (!all.length || (e.shiftKey ? at > 0 : at >= 0 && at < all.length - 1)) return;
      e.preventDefault();
      all[e.shiftKey ? all.length - 1 : 0].focus();
    };
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("keydown", key);
      was?.focus?.();
    };
  }, []);
  return createPortal(
    <div className="m-scrim" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="m-sheet" role="dialog" aria-modal="true" aria-label={label} tabIndex={-1} ref={box}>
        <button type="button" className="m-close" aria-label="Close" title="Close" onClick={onClose}>
          <Icon name="x" size={16} />
        </button>
        {children}
      </div>
    </div>,
    document.querySelector(".m-app")!,
  );
}
