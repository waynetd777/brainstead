// Copyright © 2026 Wayne Davies. Free software under the GNU General Public License, version 3 or later.
// See LICENSE for the full text.
// SPDX-License-Identifier: GPL-3.0-or-later

// `@tauri-apps/api/core` in the app: the pages' calls under the desktop's names go to the phone's engine
// (`phone_call`); the rest are the app's own.

import { convertFileSrc as url, invoke as own } from "../../../node_modules/@tauri-apps/api/core";
import { changed } from "../channel";
import { READS } from "../reads";

// The page a note is laid out on for its PDF (files.ts) is a frame. Tauri answers only the page it's in,
// so it calls through that.
interface Tauri {
  invoke: typeof own;
}
type Home = { __TAURI_INTERNALS__?: Tauri };
const home = window.parent === window ? undefined : (window.parent as unknown as Home).__TAURI_INTERNALS__;
if (home) (window as unknown as Home).__TAURI_INTERNALS__ ??= home;
const call: typeof own = home ? (cmd, args, options) => home.invoke(cmd, args, options) : own;

export * from "../../../node_modules/@tauri-apps/api/core";

export async function invoke<T>(cmd: string, args: Record<string, unknown> = {}): Promise<T> {
  // Plugins (the opener, events) and the app's own.
  if (/^(plugin:|sync_|file_|lock_|shared_)/.test(cmd)) return call<T>(cmd, args);
  // The desktop's settings aren't the phone's: a change to one is only kept in the page.
  if (cmd === "settings_write") return args.settings as T;
  const v = await call<T>("phone_call", { cmd, args });
  if (/^(task_toggle|capture)$/.test(cmd)) void call("lock_tap").catch(() => {});
  if (!READS.test(cmd)) changed();
  return v;
}

/** A vault file's URL: `doc_read` gives "vault" as the root. */
export const convertFileSrc = (path: string) => url(path.replace(/^vault\//, ""), "vault");
