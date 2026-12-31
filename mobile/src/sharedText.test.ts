// Copyright © 2026 Wayne Davies. Free software under the GNU General Public License, version 3 or later.
// See LICENSE for the full text.
// SPDX-License-Identifier: GPL-3.0-or-later

import { expect, it } from "vitest";
import { sharedText } from "./sharedText";

it("names a link after its page, and leaves other words alone", () => {
  expect(sharedText("Orbit App", "https://example.com/a")).toBe("[Orbit App](https://example.com/a)");
  expect(sharedText("Notes [draft]", "https://example.com/a_(b)")).toBe("[Notes (draft)](https://example.com/a_%28b%29)");
  expect(sharedText("", "https://example.com/a")).toBe("https://example.com/a");
  expect(sharedText("Orbit App", "Read this https://example.com/a")).toBe("Read this https://example.com/a");
  expect(sharedText("Only a title", " ")).toBe("Only a title");
});
