// Copyright © 2026 Wayne Davies. Free software under the GNU General Public License, version 3 or later.
// See LICENSE for the full text.
// SPDX-License-Identifier: GPL-3.0-or-later

import { act, cleanup, render, waitFor } from "@testing-library/react";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

const cut = vi.hoisted(() => ({ size: 0 }));
vi.mock("./parts", async (original) => {
  const m = await original<typeof import("./parts")>();
  return { ...m, splitParts: (md: string) => m.splitParts(md, cut.size || undefined) };
});
vi.mock("@tauri-apps/api/core", () => ({
  convertFileSrc: (p: string) => `asset://${p}`,
  invoke: vi.fn(async (cmd: string, args: { targets: string[] }) => (cmd === "links_resolve" ? args.targets.map((t) => `${t}.md`) : null)),
}));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async () => () => {}) }));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: vi.fn(), openPath: vi.fn() }));
vi.mock("mermaid", () => ({ default: { initialize: vi.fn(), render: vi.fn(async () => ({ svg: "<svg></svg>" })) } }));

import { drawWhole, Markdown } from "./Markdown";
import { splitParts } from "./parts";

afterEach(() => {
  cleanup();
  cut.size = 0;
});

const drawn = (content: string, size: number) => {
  cut.size = size;
  const r = render(<Markdown content={content} path="A.md" root="/v" onTick={() => {}} />);
  const el = r.container.querySelector(".prose")!;
  el.normalize();
  // Between blocks there's a line break, or nothing where two parts meet; ids the page makes up differ.
  const html = el.innerHTML.replace(/>\s*\n\s*</g, "><").replace(/_r_\w+_/g, "");
  r.unmount();
  return html;
};

const FIXTURES = "tests/fixtures/vault";
const notes = readdirSync(FIXTURES, { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".md"));

const TRICKY: Record<string, string> = {
  "a fence with headings in it": "Start\n\n```\n\n# Not a heading\n\ntext\n\n````\n\n# Nor this\n\n```\n\n# After\n\nEnd\n",
  "a fence in a list": "- item\n\n  ```\n  a\n\n# b\n\n  ```\n\n# c\n\ntext\n",
  "a fence in a quote": "> ```\n> a\n\n# b\n\ntext\n\n> ```\n> # c\n> ```\n\n# d\n",
  "a loose list": "- one\n\n- two\n\n  more of two\n\n- three\n\n1. a\n\n2. b\n\nText\n",
  maths: "$$\na\n\nb = c\n$$\n\nText\n\n$$x$$ in a line\n\nMore\n",
  "html over blank lines":
    "<details>\n<summary>More</summary>\n\nInside\n\n# Heading inside\n\n</details>\n\nAfter\n\n<div>\n\nNever closed\n\nEnd\n",
  "a comment": "Text\n\n<!-- hidden\n\nstill hidden\n\n-->\n\nShown\n",
  "a tag in code": "Use `<div>` here.\n\nNext\n\n# Heading\n\nLast\n",
  "repeated headings": "# Notes\n\na\n\n# Notes\n\nb\n\n## Notes\n\nc\n",
  "link definitions and footnotes": "See [this][a] and that.[^1]\n\nText\n\n[a]: https://example.com\n\n[^1]: A note.\n",
  tasks: "- [ ] one\n- [x] two\n\n# Later\n\n- [ ] three ^q3\n\nText ^q4\n",
  "a table and quotes": "| a | b |\n|---|---|\n| 1 | 2 |\n\n> [!note] Title\n> Body\n\n> quote\n\nText\n\nSetext\n===\n\nEnd\n",
  "windows line ends": "# One\r\n\r\ntext\r\n\r\n# Two\r\n\r\n- [ ] a\r\n",
};

describe("a note drawn in parts", () => {
  it.each(Object.entries(TRICKY))("is the same as drawn whole: %s", (_, md) => {
    expect(drawn(md, 1)).toBe(drawn(md, Infinity));
  });
  it.each(notes)("is the same as drawn whole: %s", (f) => {
    const md = readFileSync(join(FIXTURES, f), "utf8");
    expect(drawn(md, 1)).toBe(drawn(md, Infinity));
  });
  it("loses nothing, and knows each part's line", () => {
    cut.size = 1;
    for (const md of Object.values(TRICKY)) {
      const parts = splitParts(md, 1);
      expect(parts.map((p) => p.text).join("")).toBe(md);
      for (const p of parts) expect(md.split("\n")[p.line]).toBe(p.text.split("\n")[0]);
    }
    expect(splitParts(TRICKY["repeated headings"], 1).length).toBeGreaterThan(3);
  });

  const long = Array.from({ length: 40 }, (_, i) => `## Part ${i}\n\nAbout [[Orbit App]].\n\n- [ ] Task ${i}\n\n`).join("");
  it("draws the start at once and the rest after, when asked to", async () => {
    cut.size = 100;
    const said: boolean[] = [];
    const { container } = render(<Markdown content={long} path="A.md" root="/v" gradual onDrawn={(all) => said.push(all)} />);
    const heads = () => container.querySelectorAll("h2").length;
    expect(heads()).toBeGreaterThan(0);
    expect(heads()).toBeLessThan(10);
    const first = container.querySelector("h2");
    await waitFor(() => expect(said.at(-1)).toBe(true));
    expect(heads()).toBe(40);
    expect(container.querySelector("h2")).toBe(first);
  });
  it("is drawn whole at once when something needs it, and stays so", async () => {
    cut.size = 100;
    const at = (gradual: boolean) => <Markdown content={long} path="A.md" root="/v" gradual={gradual} />;
    const { container, rerender, unmount } = render(at(true));
    const heads = () => container.querySelectorAll("h2").length;
    expect(heads()).toBeLessThan(10);
    rerender(at(false)); // Find opens, and closes.
    expect(heads()).toBe(40);
    rerender(at(true));
    expect(heads()).toBe(40);
    unmount();
    const again = render(at(true)).container;
    expect(again.querySelectorAll("h2").length).toBeLessThan(10);
    act(() => drawWhole()); // A copy, or Export PDF.
    expect(again.querySelectorAll("h2").length).toBe(40);
  });
  it("keeps what's drawn when the note changes elsewhere", async () => {
    cut.size = 100;
    const at = (content: string) => <Markdown content={content} path="A.md" root="/v" gradual />;
    const { container, rerender } = render(at(long));
    await waitFor(() => expect(container.querySelectorAll("h2").length).toBe(40));
    const first = container.querySelector("h2");
    rerender(at(`${long}## Added\n\nText\n`));
    await waitFor(() => expect(container.querySelectorAll("h2").length).toBe(41));
    expect(container.querySelector("h2")).toBe(first);
  });
});
