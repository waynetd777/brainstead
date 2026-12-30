// Copyright © 2026 Wayne Davies. Free software under the GNU General Public License, version 3 or later.
// See LICENSE for the full text.
// SPDX-License-Identifier: GPL-3.0-or-later

import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ImageViewerHost, imageView } from "./ImageViewer";

afterEach(() => {
  vi.restoreAllMocks();
  cleanup();
  imageView.set(null);
  document.body.innerHTML = "";
});

/** useDismiss listens for presses from the next tick, so a press straight after opening wouldn't count. */
const settle = () => act(() => new Promise<void>((r) => setTimeout(r, 1)));

describe("an image full size", () => {
  it("stays open for the window's own buttons and a drag of the title bar, and closes for a press elsewhere", async () => {
    const bar = document.body.appendChild(document.createElement("div"));
    bar.setAttribute("data-tauri-drag-region", "true");
    const ctl = document.body.appendChild(document.createElement("div"));
    ctl.className = "winctl";
    const close = ctl.appendChild(document.createElement("button"));
    const elsewhere = document.body.appendChild(document.createElement("p"));

    render(<ImageViewerHost />);
    act(() => imageView.set({ url: "asset://images/diagram.png", alt: "Orbit App diagram" }));
    const dialog = screen.getByRole("dialog", { name: "Orbit App diagram" });
    expect(dialog.closest(".scrim.mfull")).not.toBeNull();
    await settle();

    fireEvent.mouseDown(close);
    fireEvent.mouseDown(bar);
    expect(screen.getByRole("dialog", { name: "Orbit App diagram" })).toBe(dialog);
    fireEvent.mouseDown(elsewhere);
    expect(screen.queryByRole("dialog", { name: "Orbit App diagram" })).toBeNull();
  });

  it("zooms with its buttons, a click and two fingers, and Fit puts it back", () => {
    vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(400);
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(300);
    render(<ImageViewerHost />);
    act(() => imageView.set({ url: "asset://images/diagram.png", alt: "Orbit App diagram" }));
    const img = screen.getByRole("img");
    // jsdom writes translate(0px, 0px) as translate(0px).
    const at = () => {
      const m = /translate\((.+?)px(?:, (.+)px)?\) scale\((.+)\)/.exec(img.style.transform)!;
      return [m[1], m[2] ?? 0, m[3]].map((n) => Number(n) + 0);
    };
    const press = (name: string) => fireEvent.click(screen.getByRole("button", { name }));

    press("Zoom in");
    expect(at()[2]).toBeCloseTo(1.2);
    press("Zoom out");
    press("Zoom out");
    expect(at()).toEqual([0, 0, 1]);

    const finger = (id: number, clientX: number) => ({ pointerId: id, clientX, clientY: 100, isPrimary: id === 1, buttons: 1 });
    fireEvent.pointerDown(img, finger(1, 100));
    fireEvent.pointerDown(img, finger(2, 200));
    fireEvent.pointerMove(img, finger(2, 300));
    expect(at()).toEqual([-100, -100, 2]);
    fireEvent.pointerUp(img, finger(2, 300));
    // It can't be dragged off the edge.
    fireEvent.pointerMove(img, finger(1, 900));
    expect(at()).toEqual([0, -100, 2]);
    fireEvent.pointerUp(img, finger(1, 900));
    // The end of a drag isn't a click.
    fireEvent.click(img);
    expect(at()[2]).toBe(2);

    press("Fit");
    expect(at()).toEqual([0, 0, 1]);
    fireEvent.pointerDown(img, finger(1, 100));
    fireEvent.pointerUp(img, finger(1, 100));
    fireEvent.click(img, { clientX: 100, clientY: 100 });
    expect(at()).toEqual([-100, -100, 2]);
  });
});
