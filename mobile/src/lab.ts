// Copyright © 2026 Wayne Davies. Free software under the GNU General Public License, version 3 or later.
// See LICENSE for the full text.
// SPDX-License-Identifier: GPL-3.0-or-later

// The sync between the phone and the desktop, as the phone and the panel show it. The commands are
// the prototype server's own (`lab_*`, src-tauri/mobile-server).

import { invoke } from "@tauri-apps/api/core";
import { hear } from "./channel";
import { labError, labStatus, said, type LabStatus } from "./labStatus";

export * from "./labStatus";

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
