// Copyright © 2026 Wayne Davies. Free software under the GNU General Public License, version 3 or later.
// See LICENSE for the full text.
// SPDX-License-Identifier: GPL-3.0-or-later

// The sync between the phone and the desktop, as the phone and the panel show it. The commands are
// the prototype server's own (`lab_*`, src-tauri/mobile-server).

import { invoke } from "@tauri-apps/api/core";
import { Store, useStore } from "../../src/store";
import { hear } from "./channel";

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

let asked = 0;
async function read() {
  const n = ++asked;
  try {
    const s = await invoke<LabStatus>("lab_status");
    if (n !== asked) return;
    labStatus.set(s);
    labError.set(null);
  } catch (e) {
    if (n === asked) labError.set(said(e));
  }
}

/** Reads the status now and after every change. */
export function followLab(): () => void {
  void read();
  return hear((m) => {
    if (m.type === "changed") void read();
  });
}

export const lab = {
  sync: () => invoke<LabStatus>("lab_sync"),
  offline: (on: boolean) => invoke<LabStatus>("lab_offline", { on }),
  desktopChange: (t: { path: string; line?: number; lineText?: string }) => invoke<null>("lab_desktop_change", { ...t }),
  dismiss: (id: string) => invoke<LabStatus>("lab_dismiss", { id }),
  restart: () => invoke<LabStatus>("lab_restart"),
};

/** The sync in a few words, for the phone's button and the sheet's title. */
export function syncLine(s: LabStatus): string {
  const n = s.queue.length;
  const waiting = n === 1 ? "1 change waiting" : `${n} changes waiting`;
  if (s.problems.length) return s.problems.length === 1 ? "1 change didn’t go through" : `${s.problems.length} changes didn’t go through`;
  if (s.offline) return n ? `Offline, ${waiting}` : "Offline";
  return n ? waiting : "Up to date";
}
