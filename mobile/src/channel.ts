// Copyright © 2026 Wayne Davies. Free software under the GNU General Public License, version 3 or later.
// See LICENSE for the full text.
// SPDX-License-Identifier: GPL-3.0-or-later

// Between the two frames and the panel, which are pages of their own: that something changed, what
// the phone last had open (for "Desktop changed this"), and the panel's theme.

export interface Target {
  path: string;
  line?: number;
  lineText?: string;
  /** What to call it in the panel. */
  name: string;
}

export type Said = { type: "changed" } | { type: "target"; target: Target } | { type: "theme"; theme: "system" | "light" | "dark" };

const channel = new BroadcastChannel("brainstead-mobile");
const here = new Set<(m: Said) => void>();
channel.onmessage = (e: MessageEvent<Said>) => here.forEach((f) => f(e.data));

export function hear(f: (m: Said) => void): () => void {
  here.add(f);
  return () => void here.delete(f);
}

/** Tells the other pages, and this one. */
export function say(m: Said) {
  channel.postMessage(m);
  here.forEach((f) => f(m));
}

export const changed = () => say({ type: "changed" });
