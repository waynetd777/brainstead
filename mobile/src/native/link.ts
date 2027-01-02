// Copyright © 2026 Wayne Davies. Free software under the GNU General Public License, version 3 or later.
// See LICENSE for the full text.
// SPDX-License-Identifier: GPL-3.0-or-later

// Pairing with the computer, in the app. The same exports as ../link.ts, which is the prototype's.

import { forgetOpened } from "../bookmarks";
import { invoke } from "@tauri-apps/api/core";
import { Store, useStore } from "../../../src/store";
import type { Found } from "../link";
import { said } from "../labStatus";
import { copyAll, lab, refreshStatus } from "./lab";
import { linked } from "./linked";

export type { Found } from "../link";

/** A tablet's shorter side is 600 points or more. */
export const thisKind = () => (Math.min(screen.width, screen.height) >= 600 ? "tablet" : "phone");

/** Being set up: the setup stays until Start, though it's paired from the moment the code is right. */
const settingUp = new Store(false);

export const useLinked = () => {
  const { state } = useStore(linked);
  return useStore(settingUp) ? null : state;
};
export const useComputer = () => useStore(linked).computer;

export const find = () => invoke<Found[]>("sync_find");

export async function pair(at: Found, code: string): Promise<void> {
  try {
    settingUp.set(true);
    await invoke<string>("sync_pair", { host: at.host, port: at.port, code });
  } catch (e) {
    settingUp.set(false);
    throw new Error(said(e), { cause: e });
  }
}

/** Where the paired computer is now, typed in. Kept once it has answered there, then synced with. */
export async function moveTo(at: { host: string; port: number }): Promise<void> {
  try {
    await invoke("sync_address", at);
  } catch (e) {
    throw new Error(said(e), { cause: e });
  }
  await lab.sync();
}

export const firstCopy = copyAll;
export const start = () => {
  settingUp.set(false);
  void refreshStatus();
};

export async function unpair(): Promise<void> {
  await invoke("sync_unpair");
  forgetOpened();
  // Nothing of the old notes stays in the page.
  location.reload();
}
export const pairAgain = unpair;
