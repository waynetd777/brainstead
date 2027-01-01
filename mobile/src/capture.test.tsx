// Copyright © 2026 Wayne Davies. Free software under the GNU General Public License, version 3 or later.
// See LICENSE for the full text.
// SPDX-License-Identifier: GPL-3.0-or-later

// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { InboxItem } from "../../src/api";

const invoke = vi.fn((_cmd: string, _args?: unknown): Promise<unknown> => Promise.resolve([]));
vi.mock("@tauri-apps/api/core", () => ({
  invoke: (c: string, a?: unknown) => invoke(c, a),
  convertFileSrc: (p: string) => p,
  isTauri: () => false,
  transformCallback: () => 0,
}));
const { ClarifySheet } = await import("./Clarify");

const capture = (name: string): InboxItem => ({
  kind: "capture",
  path: `sources/${name}`,
  line: 0,
  lineText: "Email",
  text: name.replace(/\.md$/, ""),
  stamp: "2026-12-30 09:00",
  block: null,
});
const names = () => screen.getAllByRole("button").map((b) => b.textContent);
// Sheets open in the app's own element.
beforeEach(() => {
  document.body.className = "m-app";
});
afterEach(() => {
  cleanup();
  invoke.mockClear();
});

it("offers an email what the phone can do, and says what the computer does", async () => {
  const done = vi.fn();
  render(<ClarifySheet i={capture("Email. Thread. Launch - 2026-12-30.md")} onClose={done} />);
  expect(names()).toEqual(
    expect.arrayContaining(["Launch", "To Do", "New project", "Waiting for", "Keep in Sources", "Move to the Trash"]),
  );
  expect(names()).not.toContain("Done");
  expect(screen.getByText(/draft a reply or ingest it into the wiki, use your computer/)).toBeTruthy();
  expect(screen.getByLabelText<HTMLTextAreaElement>("What to do, in your words").value).toBe(
    "Follow up on [[Email. Thread. Launch - 2026-12-30]]",
  );
  fireEvent.click(screen.getByText("Keep in Sources"));
  await waitFor(() => expect(done).toHaveBeenCalled());
  expect(invoke).toHaveBeenCalledWith("inbox_keep", { path: "sources/Email. Thread. Launch - 2026-12-30.md" });
});

it("keeps or trashes a transcript, whose note is made on the computer", () => {
  render(<ClarifySheet i={capture("Teams. Transcript. Steerco - 2026-12-30.md")} onClose={() => {}} />);
  expect(names()).toEqual(expect.arrayContaining(["Keep in Sources", "Move to the Trash"]));
  expect(names()).not.toContain("To Do");
  expect(screen.getByText(/make a meeting note from it or ingest it, use your computer/)).toBeTruthy();
});

it("closes to show what it opens", () => {
  const closed = vi.fn();
  render(<ClarifySheet i={capture("Email. Thread. Launch - 2026-12-30.md")} onClose={closed} />);
  fireEvent.click(screen.getByTitle("Read it in full"));
  expect(closed).toHaveBeenCalled();
});

it("names a file it can't show", () => {
  render(<ClarifySheet i={capture("Plan.pdf")} onClose={() => {}} />);
  expect(screen.getByText(/only on your computer/)).toBeTruthy();
});
