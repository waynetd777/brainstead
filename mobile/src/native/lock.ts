// Copyright © 2026 Wayne Davies. Free software under the GNU General Public License, version 3 or later.
// See LICENSE for the full text.
// SPDX-License-Identifier: GPL-3.0-or-later

// The app's lock, in the app: native code covers the page and asks (mobile/native). The same exports as
// ../lock.ts, which is the prototype's.

import { invoke } from "@tauri-apps/api/core";
import type { Lock } from "../lock";

export type { Lock } from "../lock";

export const readLock = (): Promise<Lock | null> => invoke<Lock>("lock_get");
/** Switching it off asks first. */
export const setLock = (on: boolean): Promise<Lock | null> => invoke<Lock>("lock_set", { on });
