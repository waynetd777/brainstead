// Copyright © 2026 Wayne Davies. Free software under the GNU General Public License, version 3 or later.
// See LICENSE for the full text.
// SPDX-License-Identifier: GPL-3.0-or-later

import { expect, it } from "vitest";
import { addressOf, PORT } from "./address";

it("reads an address as the computer shows it, with its port or without", () => {
  expect(addressOf(" 192.168.1.20 ")).toEqual({ host: "192.168.1.20", port: PORT });
  expect(addressOf("192.168.1.20:51234")).toEqual({ host: "192.168.1.20", port: 51234 });
});
