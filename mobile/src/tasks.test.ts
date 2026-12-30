// Copyright © 2026 Wayne Davies. Free software under the GNU General Public License, version 3 or later.
// See LICENSE for the full text.
// SPDX-License-Identifier: GPL-3.0-or-later

import { describe, expect, it } from "vitest";
import type { TaskRow } from "../../src/api";
import { findChosen, taskWords, undoSteps } from "./tasks";

describe("taskWords", () => {
  it("leaves the dates, tags and fields to the row", () => {
    expect(taskWords("Call [[Maya|her]] about it #context/calls [effort:: 15m] 📅 2026-10-06")).toBe("Call her about it");
  });
  it("keeps a task that is nothing else", () => {
    expect(taskWords("#followup")).toBe("#followup");
  });
});

/** The file after each step, as the server's replace_task makes it. */
function play(file: string[], steps: ReturnType<typeof undoSteps>) {
  const f = [...file];
  for (const s of steps) {
    expect(f[s.line]).toBe(s.lineText);
    f.splice(s.line, 1, ...s.lines);
  }
  return f;
}

describe("undoSteps", () => {
  it("puts a plain task back", () => {
    expect(play(["a", "- [x] b ✅ 2026-10-05", "c"], undoSteps(1, ["- [x] b ✅ 2026-10-05"], "- [ ] b"))).toEqual(["a", "- [ ] b", "c"]);
  });
  it("takes a repeating task’s next time away again", () => {
    const now = ["- [ ] b 🔁 every day 📅 2026-10-06", "- [x] b 🔁 every day 📅 2026-10-05 ✅ 2026-10-05"];
    expect(play(["a", ...now, "c"], undoSteps(1, now, "- [ ] b 🔁 every day 📅 2026-10-05"))).toEqual([
      "a",
      "- [ ] b 🔁 every day 📅 2026-10-05",
      "c",
    ]);
  });
  it("has nothing to offer for a task the tick took away", () => {
    expect(undoSteps(1, [], "- [ ] b 🏁 delete")).toEqual([]);
  });
});

describe("findChosen", () => {
  const row = (line: number, lineText: string, path = "a.md") => ({ path, line, lineText }) as TaskRow;
  it("follows a task that moved", () => {
    expect(findChosen([row(1, "- [ ] x"), row(4, "- [ ] b")], row(2, "- [ ] b"))?.line).toBe(4);
  });
  it("tells two alike apart by their line", () => {
    expect(findChosen([row(1, "- [ ] b"), row(4, "- [ ] b")], row(4, "- [ ] b"))?.line).toBe(4);
  });
  it("shows what the desktop changed it to, and nothing from another note", () => {
    expect(findChosen([row(2, "- [ ] new b")], row(2, "- [ ] b"))?.lineText).toBe("- [ ] new b");
    expect(findChosen([row(2, "- [ ] b", "other.md")], row(2, "- [ ] b"))).toBeUndefined();
  });
});

it("leaves out the project a task ends with, which its row shows apart", () => {
  expect(taskWords("Order the parts [[Project. Garden]] #context/errands")).toBe("Order the parts");
  expect(taskWords("Ask about [[Project. Garden]] on Friday")).toBe("Ask about Project. Garden on Friday");
});
