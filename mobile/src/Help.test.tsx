// Copyright © 2026 Wayne Davies. Free software under the GNU General Public License, version 3 or later.
// See LICENSE for the full text.
// SPDX-License-Identifier: GPL-3.0-or-later

import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it } from "vitest";
import conf from "../src-tauri/tauri.conf.json";
import { HelpButton } from "./Help";

it("says which version this is at the bottom of Help: the one the app is built as", () => {
  document.body.className = "m-app"; // Sheets open in the app's own element.
  Element.prototype.scrollIntoView = () => {}; // jsdom has none.
  render(<HelpButton at="Today" />);
  fireEvent.click(screen.getByRole("button", { name: "Help" }));
  expect(screen.getByText(`Brainstead ${conf.version}`)).toBeTruthy();
});
