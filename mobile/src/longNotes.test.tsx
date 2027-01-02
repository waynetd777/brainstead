// Copyright © 2026 Wayne Davies. Free software under the GNU General Public License, version 3 or later.
// See LICENSE for the full text.
// SPDX-License-Identifier: GPL-3.0-or-later

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  content: "",
  backlinks: [] as unknown[],
  marks: [] as unknown[],
  calls: [] as [string, unknown][],
  wait: null as Promise<void> | null,
}));
vi.mock("@tauri-apps/api/core", () => ({
  convertFileSrc: (p: string) => p,
  invoke: vi.fn(async (cmd: string, args: Record<string, unknown>) => {
    h.calls.push([cmd, args]);
    await h.wait;
    if (cmd === "links_resolve") return (args.targets as string[]).map(() => null);
    if (cmd === "doc_read")
      return {
        meta: { summary: { path: args.path, title: "Long", layer: "note" }, backlinks: h.backlinks },
        content: h.content,
        root: "vault",
        version: "1",
      };
    if (cmd === "files_recent")
      return {
        opened: (args.opened as string[]).map((path) => ({ path, title: path.replace(".md", ""), layer: "note", mtime: 1 })),
        changed: [{ path: "A.md", title: "Apple pie", layer: "note", mtime: 1 }],
      };
    if (cmd === "bookmarks") return h.marks;
    if (cmd === "bookmark_set") return { target: args.target ?? "Long", before: "Next" };
    if (cmd === "search") return { total: 0, hits: [] };
    return null;
  }),
}));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async () => () => {}) }));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: vi.fn(), openPath: vi.fn() }));

import { Note } from "./Note";
import { SearchPage } from "./SearchPage";

const scrolled: Element[] = [];
Element.prototype.scrollIntoView = function () {
  scrolled.push(this);
};
Element.prototype.scrollTo = () => {};
vi.stubGlobal(
  "BroadcastChannel",
  class {
    postMessage() {}
  },
);

afterEach(() => {
  cleanup();
  scrolled.length = h.calls.length = 0;
  h.wait = null;
  h.marks = [];
  localStorage.clear();
});

const LONG = Array.from({ length: 60 }, (_, i) => `## Part ${i}\n\n${"Words about the launch. ".repeat(20)}\n\n`).join("");

it("shows a spinner, then the start of a long note, then the rest, and goes to a heading when it's there", async () => {
  h.content = LONG;
  h.backlinks = Array.from({ length: 30 }, (_, i) => ({ path: `N${i}.md`, title: `Note ${i}`, layer: "note" }));
  const { container } = render(<Note at={{ screen: "doc", path: "Long.md", anchor: "Part 55" }} back />);
  expect(screen.getByRole("status").textContent).toBe("Opening…");
  await screen.findByText("Loading the rest…");
  expect(container.querySelectorAll("h2").length).toBeLessThan(30);
  await screen.findByText("Linked from");
  expect(container.querySelectorAll("h2").length).toBe(60);
  expect(scrolled.map((e) => e.textContent)).toEqual(["Part 55"]);
  expect(screen.queryByText("Loading the rest…")).toBeNull();
  expect(container.querySelectorAll(".m-notelink").length).toBe(20);
  fireEvent.click(screen.getByRole("button", { name: "Show all 30" }));
  expect(container.querySelectorAll(".m-notelink").length).toBe(30);
});

it("asks only for the notes Search shows, with a spinner until they come, and while searching", async () => {
  let go = () => {};
  h.wait = new Promise((r) => (go = r));
  render(<SearchPage />);
  expect(screen.getByRole("status").textContent).toBe("Loading…");
  expect(h.calls).toEqual([["files_recent", { opened: [], changed: 20 }]]);
  go();
  await screen.findByText("Apple pie");
  h.wait = new Promise((r) => (go = r));
  fireEvent.change(screen.getByRole("searchbox"), { target: { value: "apple" } });
  await screen.findByText("Searching…");
  go();
  await waitFor(() => expect(screen.getByRole("status").textContent).toContain("Nothing for"));
});

it("lists the notes opened here first, and the bookmarks, which can be removed", async () => {
  h.content = "Short";
  h.backlinks = [];
  h.marks = [
    { target: "Long", path: "Long.md", title: "Long", away: false },
    { target: "Report", path: null, title: "Report", away: true },
  ];
  const { unmount } = render(<Note at={{ screen: "doc", path: "Long.md" }} back />);
  fireEvent.click(await screen.findByRole("button", { name: "Remove the bookmark" }));
  expect(h.calls).toContainEqual(["bookmark_set", { path: "Long.md", on: false }]);
  await screen.findByText("Short");
  unmount();

  render(<SearchPage />);
  await screen.findByText("Opened recently");
  expect([...document.querySelectorAll(".m-hit b")].map((b) => b.textContent)).toEqual(["Long", "Apple pie"]);
  fireEvent.click(screen.getByRole("button", { name: "Bookmarks" }));
  await screen.findByText("On your computer");
  expect(screen.getByText("Report").closest("button")!.disabled).toBe(true);
  fireEvent.click(screen.getByRole("button", { name: "Remove the bookmark for Report" }));
  expect(h.calls).toContainEqual(["bookmark_set", { target: "Report", on: false }]);
  cleanup();
  render(<SearchPage />); // The side shown last.
  await screen.findByText("On your computer");
});
