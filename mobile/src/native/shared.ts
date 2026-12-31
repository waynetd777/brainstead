// Copyright © 2026 Wayne Davies. Free software under the GNU General Public License, version 3 or later.
// See LICENSE for the full text.
// SPDX-License-Identifier: GPL-3.0-or-later

// What other apps share to Brainstead, in the app. The same export as ../shared.ts, which is the
// prototype's.

import { invoke } from "@tauri-apps/api/core";
import { api } from "../../../src/api";
import { captureStamp, prepareCapture } from "../../../src/Capture";
import { toast } from "../../../src/Toast";
import { said } from "../labStatus";
import { sharedText } from "../sharedText";

interface Shared {
  text: string;
  title: string | null;
  kind: "task" | "thought" | null;
  at: number | null;
  id: string | null;
}

/** An iPhone's share panel has asked already, so its go straight to the Inbox; Android's opens the
 *  Capture sheet. Looked for now, on coming back and when Android says so. */
export function followShared(open: (text: string) => void): () => void {
  let busy = false;
  const take = async () => {
    if (busy || document.visibilityState !== "visible") return;
    busy = true;
    try {
      let added = 0;
      for (const s of await invoke<Shared[]>("shared_take")) {
        if (!s.id) {
          open(sharedText(s.title ?? "", s.text));
          continue;
        }
        const at = new Date(s.at ?? Date.now());
        const text = prepareCapture(s.kind ?? "thought", s.text);
        if (text) await api.capture(s.kind ?? "thought", text, captureStamp(at));
        await invoke("shared_done", { id: s.id });
        if (text) added++;
      }
      if (added)
        toast(added === 1 ? "Added what you shared to the Inbox" : `Added ${added} things you shared to the Inbox`, undefined, "ok");
    } catch (e) {
      toast(`What you shared isn’t in the Inbox yet: ${said(e)}`, undefined, "bad");
    } finally {
      busy = false;
    }
  };
  const look = () => void take();
  look();
  document.addEventListener("visibilitychange", look);
  window.addEventListener("brainstead-shared", look);
  return () => {
    document.removeEventListener("visibilitychange", look);
    window.removeEventListener("brainstead-shared", look);
  };
}
