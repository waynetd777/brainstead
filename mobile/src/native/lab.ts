// Copyright © 2026 Wayne Davies. Free software under the GNU General Public License, version 3 or later.
// See LICENSE for the full text.
// SPDX-License-Identifier: GPL-3.0-or-later

// The sync as the pages show it, in the app. The same exports as ../lab.ts, which is the prototype's.

import { listen } from "@tauri-apps/api/event";
import { invoke } from "@tauri-apps/api/core";
import { changed, hear } from "../channel";
import { labError, labStatus, said, type LabStatus } from "../labStatus";
import { linked, type AppStatus } from "./linked";

export * from "../labStatus";

const EVERY_MS = 60_000;
/** After a change, for the next one to go with it. */
const SOON_MS = 1500;

let asked = 0;
async function read(): Promise<LabStatus | null> {
  const n = ++asked;
  try {
    const s = await invoke<AppStatus>("sync_status");
    if (n !== asked) return labStatus.get();
    const now: LabStatus = { ...s, fixture: false, sources: false, madeAt: 0, skipped: [], received: [] };
    linked.set({ state: s.paired, computer: s.computer ?? "your computer" });
    labStatus.set(now);
    labError.set(null);
    return now;
  } catch (e) {
    if (n === asked) labError.set(said(e));
    return null;
  }
}

let mine = false;
async function run(ask: boolean) {
  try {
    const n = await invoke<number>("sync_now", { ask });
    if (n) {
      // What it brought isn't a change to send.
      mine = true;
      changed();
      mine = false;
    }
  } finally {
    await read();
  }
}

/** Without being asked: being away from the computer isn't a failure. */
const quietly = () => {
  if (linked.get().state === "paired" && document.visibilityState === "visible") void run(false).catch(() => {});
};

/** Reads the status now and after every change, and keeps the notes the same as the computer's. */
export function followLab(): () => void {
  void read().then(quietly);
  let soon = 0;
  const every = window.setInterval(quietly, EVERY_MS);
  const seen = () => quietly();
  document.addEventListener("visibilitychange", seen);
  const deaf = hear((m) => {
    if (m.type !== "changed") return;
    void read();
    if (mine) return;
    window.clearTimeout(soon);
    soon = window.setTimeout(quietly, SOON_MS);
  });
  return () => {
    deaf();
    window.clearInterval(every);
    document.removeEventListener("visibilitychange", seen);
  };
}

export const lab = {
  sync: () => run(true),
  dismiss: (id: string) => invoke<void>("sync_dismiss", { id }).then(() => void read()),
};

/** The first copy; `on` gets how far it is, of 100. */
export async function copyAll(on: (part: number) => void) {
  const stop = await listen<{ done: number; of: number }>("sync-progress", (e) =>
    on(e.payload.of ? Math.round((e.payload.done / e.payload.of) * 100) : 100),
  );
  try {
    await run(true);
  } finally {
    stop();
  }
}

export const refreshStatus = read;
