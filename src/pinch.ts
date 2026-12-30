// Copyright © 2026 Wayne Davies. Free software under the GNU General Public License, version 3 or later.
// See LICENSE for the full text.
// SPDX-License-Identifier: GPL-3.0-or-later

// Moving something with one finger (or the mouse) and zooming it with two, for a diagram
// (md/Mermaid.tsx) and an image full size (ImageViewer.tsx). What's zoomed is drawn with
// `translate(x, y) scale(k)` about its top left corner.

import { useRef } from "react";

export interface View {
  x: number;
  y: number;
  k: number;
}
interface Point {
  x: number;
  y: number;
}

/** Where the fingers are: the middle of the first two and how far apart, or the one. */
function grip(points: Map<number, Point>) {
  const [a, b] = [...points.values()];
  if (!b) return { ...a, apart: 1 };
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, apart: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)) };
}

/** `v` zoomed to `k` with what was at `was` now at `now`, both from where it's drawn when not moved. */
export const zoomed = (v: View, k: number, was: Point, now: Point = was): View => ({
  k,
  x: now.x - ((was.x - v.x) * k) / v.k,
  y: now.y - ((was.y - v.y) * k) / v.k,
});

/** Answers what to call when a finger or the mouse goes down on it. `origin`: where on the screen it's
 *  drawn when not moved. `bound` keeps the zoom in range. `set` gets each change. */
export function usePinch(origin: () => Point | null, bound: (k: number) => number, set: (change: (v: View) => View) => void) {
  const held = useRef(new Map<number, Point>());
  return (e: { pointerId: number; clientX: number; clientY: number }) => {
    const points = held.current;
    const first = points.size === 0;
    points.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (!first) return;
    const move = (m: PointerEvent) => {
      if (!points.has(m.pointerId)) return;
      const was = grip(points);
      points.set(m.pointerId, { x: m.clientX, y: m.clientY });
      const now = grip(points);
      const o = origin();
      if (!o) return;
      const from = (p: Point) => ({ x: p.x - o.x, y: p.y - o.y });
      set((v) => zoomed(v, bound((v.k * now.apart) / was.apart), from(was), from(now)));
    };
    const up = (m: PointerEvent) => {
      points.delete(m.pointerId);
      if (points.size) return;
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
  };
}
