// Copyright © 2026 Wayne Davies. Free software under the GNU General Public License, version 3 or later.
// See LICENSE for the full text.
// SPDX-License-Identifier: GPL-3.0-or-later

import { useEffect, useRef, useState } from "react";
import { api } from "../../src/api";
import { CaptureKind, captureStamp, prepareCapture } from "../../src/Capture";
import { reportEditError } from "../../src/taskModel";
import { toast } from "../../src/Toast";
import { Sheet } from "./Sheet";

/** What was typed but not added: closing the sheet by mistake doesn't lose it. */
const draft: { kind: CaptureKind; text: string } = { kind: "task", text: "" };

/** Words shared from another app, for the sheet when it opens; what was typed before stays under them. */
export function draftShared(text: string) {
  const all = [text, draft.text.trim()].filter(Boolean).join("\n");
  // More than a line is more likely a thought.
  Object.assign(draft, { kind: all.includes("\n") ? "thought" : "task", text: all });
}

export function CaptureSheet({ onClose }: { onClose: () => void }) {
  const [kind, setKind] = useState<CaptureKind>(draft.kind);
  const [text, setText] = useState(draft.text);
  const [busy, setBusy] = useState(false);
  const box = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    Object.assign(draft, { kind, text });
  }, [kind, text]);
  useEffect(() => {
    box.current?.focus();
  }, []);
  const ready = prepareCapture(kind, text);
  const add = async () => {
    if (!ready || busy) return;
    setBusy(true);
    try {
      toast(await api.capture(kind, ready, captureStamp()), undefined, "ok");
      Object.assign(draft, { kind, text: "" });
      onClose();
    } catch (e) {
      reportEditError(e);
      setBusy(false);
    }
  };
  return (
    <Sheet label="Capture" onClose={onClose}>
      <textarea
        ref={box}
        className="m-capture"
        rows={4}
        aria-label={kind === "task" ? "A task" : "A thought"}
        placeholder={kind === "task" ? "What needs doing?" : "What’s on your mind?"}
        enterKeyHint={kind === "task" ? "done" : "enter"}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          // A task is one line, so Return adds it; a thought can have several.
          if (e.key === "Enter" && (kind === "task" || e.metaKey) && !e.nativeEvent.isComposing) {
            e.preventDefault();
            void add();
          }
        }}
      />
      <div className="m-capturebar">
        <div className="m-seg" role="group" aria-label="What to capture">
          {(["task", "thought"] as const).map((k) => (
            <button
              type="button"
              key={k}
              aria-pressed={kind === k}
              title={k === "task" ? "Add it as a task" : "Add it to the Scratchpad"}
              onClick={() => {
                setKind(k);
                box.current?.focus();
              }}
            >
              {k === "task" ? "Task" : "Thought"}
            </button>
          ))}
        </div>
        <button type="button" className="m-primary" disabled={!ready || busy} title="Add this to the Inbox" onClick={() => void add()}>
          Add to Inbox
        </button>
      </div>
    </Sheet>
  );
}
