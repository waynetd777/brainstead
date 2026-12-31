// Copyright © 2026 Wayne Davies. Free software under the GNU General Public License, version 3 or later.
// See LICENSE for the full text.
// SPDX-License-Identifier: GPL-3.0-or-later

// Changing an open item's words in the Inbox: saved on leaving the box, and a choice clicked straight
// from it waits for the save and acts on the item as it is then.

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { InboxItem } from "./api";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(async () => undefined), convertFileSrc: (p: string) => p }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async () => () => {}), emit: vi.fn(async () => {}) }));

const task = (words: string): InboxItem => ({
  kind: "task",
  path: "Me. To Do List.md",
  line: 7,
  text: `${words} 📅 2026-10-10`,
  lineText: `- [ ] ${words} 📅 2026-10-10`,
  stamp: null,
});
let items = [task("Paint the fence")];
const known: Record<string, (...a: never[]) => unknown> = {
  inboxList: vi.fn(async () => items),
  projectsList: async () => [],
  weekprepStatus: async () => ({ prep: null }),
  taskReplace: vi.fn(async (_t: InboxItem, lines: string[]) => {
    items = [{ ...items[0], lineText: lines[0], text: lines[0].slice(6) }];
    return { line: 7, lineText: lines[0], undo: "Renamed" };
  }),
  inboxTaskToTodo: vi.fn(async () => ({ line: 1, lineText: "", undo: "" })),
};
const api = vi.hoisted(
  () =>
    new Proxy({} as Record<string, unknown>, {
      get: (_, k: string) =>
        known[k] ?? (k.startsWith("on") ? async () => () => {} : /(List|Transcripts)$/.test(k) ? async () => [] : async () => undefined),
    }),
);
vi.mock(import("./api"), async (orig) => ({ ...(await orig()), api: api as never }));
const { InboxScreen } = await import("./Inbox");

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  items = [task("Paint the fence")];
});

const open = async () => {
  render(<InboxScreen />);
  fireEvent.click(await screen.findByRole("button", { name: "Change its words" }));
  return screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Its words" });
};

it("saves changed words, then does the choice clicked with them", async () => {
  const box = await open();
  expect(box.value).toBe("Paint the fence");
  fireEvent.change(box, { target: { value: "Paint the gate" } });
  fireEvent.blur(box);
  fireEvent.click(screen.getByRole("button", { name: /^To Do/ }));
  await waitFor(() => expect(known.inboxTaskToTodo).toHaveBeenCalled());
  expect(vi.mocked(known.taskReplace).mock.calls[0][1]).toEqual(["- [ ] Paint the gate 📅 2026-10-10"]);
  expect(vi.mocked(known.inboxTaskToTodo).mock.calls[0]).toEqual([
    7,
    "- [ ] Paint the gate 📅 2026-10-10",
    expect.stringContaining("Paint the gate"),
  ]);
});

it("leaves the words alone on Escape", async () => {
  const box = await open();
  fireEvent.change(box, { target: { value: "Something else" } });
  fireEvent.keyDown(box, { key: "Escape" });
  await waitFor(() => expect(screen.queryByRole("textbox", { name: "Its words" })).toBeNull());
  expect(known.taskReplace).not.toHaveBeenCalled();
});
