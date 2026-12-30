// Copyright © 2026 Wayne Davies. Free software under the GNU General Public License, version 3 or later.
// See LICENSE for the full text.
// SPDX-License-Identifier: GPL-3.0-or-later

// `@tauri-apps/api/core` for the prototype: every call the pages make goes through `invoke`, to the
// local server (src-tauri/mobile-server), under the desktop's own command names.

import { changed } from "../channel";

/** Commands that change nothing on the phone; the frames read again after any other. */
const READS =
  /^(files_list|doc_read|links_resolve|asset_find|search|tasks_all|tasks_query|task_around|projects_list|inbox_list|dataview_\w+|lab_status|lab_desktop_change)$/;

export async function invoke<T>(cmd: string, args: Record<string, unknown> = {}): Promise<T> {
  // The desktop's settings aren't part of the prototype: a change to one is only kept in the page.
  if (cmd === "settings_write") return args.settings as T;
  const r = await fetch(`/api/${cmd}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Brainstead-Mobile": "1" },
    body: JSON.stringify(args),
  }).catch(() => null);
  const text = await r?.text();
  let v: unknown;
  try {
    v = JSON.parse(text ?? "");
  } catch {
    throw new Error("The prototype’s server isn’t answering. Start it again with make mobile.");
  }
  if (!r!.ok) throw v;
  if (!READS.test(cmd)) changed();
  return v as T;
}

/** A vault file's URL: `doc_read` gives "vault" as the root, so no real folder is ever in the page. */
export const convertFileSrc = (path: string) =>
  `/api/file/${path
    .replace(/^vault\//, "")
    .split("/")
    .map(encodeURIComponent)
    .join("/")}`;
