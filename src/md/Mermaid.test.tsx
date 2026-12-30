// Copyright © 2026 Wayne Davies. Free software under the GNU General Public License, version 3 or later.
// See LICENSE for the full text.
// SPDX-License-Identifier: GPL-3.0-or-later

import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";

// The library draws nothing here: the component's own boxes and buttons are what's under test.
vi.mock("mermaid", () => ({
  default: { initialize: () => {}, render: async () => ({ svg: "<svg></svg>" }) },
}));

import { Mermaid } from "./Mermaid";

afterEach(() => {
  vi.restoreAllMocks();
  cleanup();
  document.body.innerHTML = "";
});

/** useDismiss listens for presses from the next tick, so a press straight after opening wouldn't count. */
const settle = () => act(() => new Promise<void>((r) => setTimeout(r, 1)));

describe("pinching a diagram", () => {
  const at = (el: HTMLElement) => {
    const m = /translate\((.+)px, (.+)px\) scale\((.+)\)/.exec(el.querySelector<HTMLElement>(".mmd")!.style.transform)!;
    return m.slice(1).map(Number);
  };
  const finger = (id: number, clientX: number, clientY: number) => ({ pointerId: id, clientX, clientY });

  it("zooms with two fingers about the point between them, and one finger still moves it", async () => {
    // jsdom lays nothing out: a width, so the diagram is fitted at full size to begin with.
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(400);
    const { container } = render(<Mermaid src="graph TD; A-->B" />);
    await screen.findByRole("button", { name: "Full screen" });
    await settle();
    const box = container.querySelector<HTMLElement>(".mermaid")!;
    const [x, y, k] = at(box);
    expect(k).toBe(1);

    fireEvent.pointerDown(box, finger(1, 100, 100));
    fireEvent.pointerDown(box, finger(2, 200, 100));
    fireEvent.pointerMove(window, finger(2, 300, 100));
    const [px, , pk] = at(box);
    expect(pk).toBeCloseTo(k * 2);
    // What was between the fingers (150) is between them still (200).
    expect((200 - px) / pk).toBeCloseTo((150 - x) / k);

    fireEvent.pointerUp(window, finger(2, 300, 100));
    fireEvent.pointerMove(window, finger(1, 110, 130));
    expect(at(box)).toEqual([px + 10, expect.closeTo(100 - (100 - y) * 2 + 30), pk]);

    fireEvent.pointerUp(window, finger(1, 110, 130));
    fireEvent.pointerMove(window, finger(1, 500, 500));
    expect(at(box)[0]).toBe(px + 10);
  });
});

describe("the diagram full screen on Windows", () => {
  const css = readFileSync("src/styles.css", "utf8");

  // jsdom lays nothing out, so this reads the rules themselves; the app's own window shows the result.
  it("starts below the title bar, whose height is the top bar's, so the window's buttons keep their own row", () => {
    expect(css).toMatch(/html\[data-platform="windows"\] \.scrim\.mfull \{\s*top: var\(--top-h\);\s*\}/);
    expect(css).toMatch(/\.winctl button \{[^}]*height: calc\(var\(--top-h\) - 1px\);/);
    // The image viewer's buttons sit in the same scrim, so they move down with it.
    expect(css).toMatch(/\.imgfull \.mzoom \{\s*position: absolute;/);
  });

  it("stays open for the window's own buttons and a drag of the title bar, and closes for a press elsewhere", async () => {
    const bar = document.body.appendChild(document.createElement("div"));
    bar.setAttribute("data-tauri-drag-region", "true");
    const ctl = document.body.appendChild(document.createElement("div"));
    ctl.className = "winctl";
    const min = ctl.appendChild(document.createElement("button"));
    const elsewhere = document.body.appendChild(document.createElement("p"));

    render(<Mermaid src="graph TD; A-->B" />);
    fireEvent.click(await screen.findByRole("button", { name: "Full screen" }));
    const dialog = screen.getByRole("dialog", { name: "Diagram" });
    expect(dialog.closest(".scrim.mfull")).not.toBeNull();
    await settle();

    fireEvent.mouseDown(min);
    fireEvent.mouseDown(bar);
    expect(screen.getByRole("dialog", { name: "Diagram" })).toBe(dialog);
    fireEvent.mouseDown(elsewhere);
    expect(screen.queryByRole("dialog", { name: "Diagram" })).toBeNull();
  });
});
