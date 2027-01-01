// Copyright © 2026 Wayne Davies. Free software under the GNU General Public License, version 3 or later.
// See LICENSE for the full text.
// SPDX-License-Identifier: GPL-3.0-or-later

// How the sync stands, as the pages show it: the prototype's (lab.ts) and the app's (native/lab.ts).

import { Store, useStore } from "../../src/store";

export interface LabStatus {
  /** The invented notes, rather than a copy of a vault of your own. */
  fixture: boolean;
  sources: boolean;
  madeAt: number;
  /** Files that couldn't be read when the copies were made. */
  skipped: string[];
  offline: boolean;
  lastSync: number | null;
  queue: { id: string; at: number; label: string }[];
  /** How many files the computer couldn't read at the last sync. */
  unread?: number;
  problems: { id: string; label: string; message: string; at: number }[];
  /** What the desktop was last sent, newest first. */
  received: { at: number; label: string; problem: string | null }[];
}

export const labStatus = new Store<LabStatus | null>(null);
/** Why the server couldn't be asked, or null. */
export const labError = new Store<string | null>(null);
export const useLab = () => useStore(labStatus);

export const said = (e: unknown) =>
  typeof e === "object" && e && "message" in e ? String((e as { message: unknown }).message) : String(e);

/** The sync in a few words, for the phone's button and the sheet's title. */
export function syncLine(s: LabStatus): string {
  const n = s.queue.length;
  const waiting = n === 1 ? "1 change waiting" : `${n} changes waiting`;
  if (s.problems.length) return s.problems.length === 1 ? "1 change didn’t go through" : `${s.problems.length} changes didn’t go through`;
  if (s.offline) return n ? `Offline, ${waiting}` : "Offline";
  return n ? waiting : "Up to date";
}
