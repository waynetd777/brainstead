// Copyright © 2026 Wayne Davies. Free software under the GNU General Public License, version 3 or later.
// See LICENSE for the full text.
// SPDX-License-Identifier: GPL-3.0-or-later

// The vault's bookmarks (Me. Bookmarks.md) on the phone, and the notes opened on it lately.

import { invoke } from "@tauri-apps/api/core";
import { useEffect, useState } from "react";
import { Bookmark } from "../../src/api";
import { lastSeen, useVaultVersion } from "../../src/state";
import { reportEditError } from "../../src/taskModel";
import { toast } from "../../src/Toast";
import { said } from "./lab";

/** `away`: a source, which stays on the computer. */
export type Kept = Bookmark & { away: boolean };

const SEEN = "m-bookmarks";

/** The bookmarks in the list's order, null until they're read. */
export function useBookmarks(): { all: Kept[] | null; failed: string | null } {
  const v = useVaultVersion();
  const [all, setAll] = useState<Kept[] | null>(() => lastSeen.get(SEEN));
  const [failed, setFailed] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    invoke<Kept[]>("bookmarks")
      .then((b) => {
        if (!live) return;
        setAll(lastSeen.set(SEEN, b));
        setFailed(null);
      })
      .catch((e) => live && setFailed(said(e)));
    return () => {
      live = false;
    };
  }, [v]);
  return { all, failed };
}

/** Bookmarks a note, by its `path`, or takes its bookmark away: one whose note has gone by its `target`. */
export async function setBookmark(which: { path: string } | { target: string }, on: boolean): Promise<void> {
  try {
    const did = await invoke<{ target: string; before: string | null }>("bookmark_set", { ...which, on });
    const undo = () => void invoke("bookmark_set", { ...did, on: !on }).catch(reportEditError);
    toast(on ? "Bookmarked" : "Bookmark removed", { label: "Undo", run: undo }, "ok");
  } catch (e) {
    reportEditError(e);
  }
}

const OPENED = "brainstead-mobile-opened";
/** A few more than are shown, as some may have gone. */
const KEEP = 15;

/** The notes opened on this device, the last first. */
export function openedLately(): string[] {
  try {
    const all: unknown = JSON.parse(localStorage.getItem(OPENED) ?? "[]");
    return Array.isArray(all) ? all.filter((p) => typeof p === "string") : [];
  } catch {
    return [];
  }
}

export function noteOpened(path: string) {
  try {
    localStorage.setItem(OPENED, JSON.stringify([path, ...openedLately().filter((p) => p !== path)].slice(0, KEEP)));
  } catch {
    // Only a shortcut.
  }
}

/** With the copy of the vault, when the device is unpaired. */
export function forgetOpened() {
  localStorage.removeItem(OPENED);
}
