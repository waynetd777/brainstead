// Copyright © 2026 Wayne Davies. Free software under the GNU General Public License, version 3 or later.
// See LICENSE for the full text.
// SPDX-License-Identifier: GPL-3.0-or-later

import { expect, it } from "vitest";
import guide from "../../docs/mobile.md?raw";
import { sections } from "./guide";

it("has a section for each screen's ?, every one with something in it", () => {
  const all = sections(guide);
  expect(all.map((s) => s.title)).toEqual(
    expect.arrayContaining(["Pair with your computer", "Today", "Inbox", "Tasks", "Projects", "Search", "Notes"]),
  );
  expect(all.filter((s) => !s.lines.length)).toEqual([]);
  // Links and pictures aren't drawn in the app.
  expect(all.flatMap((s) => s.lines).filter((l) => /\]\(|<|`/.test(l))).toEqual([]);
});
