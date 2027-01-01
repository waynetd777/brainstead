// Copyright © 2026 Wayne Davies. Free software under the GNU General Public License, version 3 or later.
// See LICENSE for the full text.
// SPDX-License-Identifier: GPL-3.0-or-later

import { expect, it } from "vitest";
import { linkToOpen } from "./teamsLink";

it("opens an older capture's chat link in the form Teams still takes", () => {
  for (const site of ["https://teams.microsoft.com", "https://teams.cloud.microsoft"]) {
    const now = `${site}/_#/l/chat/19%3Aabc%40thread.v2/conversations`;
    expect(linkToOpen(`${site}/_#/conversations/19%3Aabc%40thread.v2`)).toBe(now);
    expect(linkToOpen(now)).toBe(now);
  }
});

it("leaves every other link alone", () => {
  for (const url of [
    "https://teams.microsoft.com/v2/",
    "https://teams.microsoft.com/l/message/19:abc@thread.v2/1",
    "https://example.com/_#/conversations/19%3Aabc",
    "mailto:maya@example.com",
  ])
    expect(linkToOpen(url)).toBe(url);
});
