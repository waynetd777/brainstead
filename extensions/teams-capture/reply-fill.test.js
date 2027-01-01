// Copyright © 2026 Wayne Davies. Free software under the GNU General Public License, version 3 or later.
// See LICENSE for the full text.
// SPDX-License-Identifier: GPL-3.0-or-later

// Put in Teams's link key and its fill (reply-fill.js). Vitest runs it with the app's tests (`make check`).

import { afterEach, beforeAll, describe, expect, it } from "vitest";

let keyOf, reusable, free, fill;
beforeAll(async () => {
  await import("./reply-fill.js");
  ({ keyOf, reusable, free, fill } = globalThis.brainsteadReply);
});

describe("keyOf", () => {
  it("reads the key Brainstead put on the chat's link", () => {
    expect(keyOf("https://teams.microsoft.com/_?brainstead-reply=18a2f9c1#/l/chat/19%3Aa/conversations")).toBe("18a2f9c1");
    expect(keyOf("https://teams.microsoft.com/v2/?x=1&brainstead-reply=ab12")).toBe("ab12");
  });
  it("takes nothing else", () => {
    expect(keyOf("https://teams.microsoft.com/_#/conversations/19%3Aa")).toBeNull();
    expect(keyOf("https://teams.microsoft.com/?brainstead-reply=../x")).toBeNull();
    expect(keyOf("https://teams.microsoft.com/?not-brainstead-reply=ab")).toBeNull();
    expect(keyOf(undefined)).toBeNull();
  });
});

describe("the tab it opens in", () => {
  const tab = (id, more) => ({
    id,
    incognito: false,
    audible: false,
    discarded: false,
    lastAccessed: id,
    url: "https://teams.cloud.microsoft/",
    ...more,
  });

  it("is the Teams tab used last, never the new one, a call, or one asleep", () => {
    const tabs = [tab(1), tab(2), tab(3, { audible: true }), tab(4, { discarded: true }), tab(5, { incognito: true }), tab(9)];
    expect(reusable(tabs, tab(9)).map((t) => t.id)).toEqual([2, 1]);
  });

  it("is free only when Teams is in no call and nothing is typed", () => {
    const page = (inside) => (document.body.innerHTML = `<div data-tid="experience-layout">${inside}</div>`);
    page('<div data-tid="chat-calling-meeting-buttons"></div><div data-tid="ckeditor" contenteditable="true"><p><br></p></div>');
    expect(free()).toBe(true);
    page('<div data-tid="ckeditor" contenteditable="true"><p>Hi Maya, about</p></div>');
    expect(free()).toBe(false);
    page('<button id="hangup-button"></button>');
    expect(free()).toBe(false);
    document.body.innerHTML = "<p>Sign in</p>";
    expect(free()).toBe(false);
    document.body.innerHTML = "";
  });
});

describe("fill", () => {
  const ours = "19:11111111-aaaa_22222222-bbbb@unq.gbl.spaces";
  const other = "19:33333333-cccc_22222222-bbbb@unq.gbl.spaces";
  const quick = { tries: 3, every: 1, settle: 1 };
  // A Teams page with a message box, and the chat list's selected item naming `open`.
  const teams = (open) => {
    document.body.innerHTML = `
      <div role="tree">
        <div data-tid="chat-list-item" id="chat-list-item_${ours}" aria-selected="${open === ours}">Maya</div>
        <div data-tid="chat-list-item" id="chat-list-item_${other}" aria-selected="${open === other}">Lena</div>
      </div>
      <div data-tid="ckeditor" contenteditable="true"></div>`;
    return document.querySelector('[data-tid="ckeditor"]');
  };
  const typedIn = (box) => (box.textContent || "").trim();
  afterEach(() => {
    document.body.innerHTML = "";
    history.replaceState(null, "", "/");
  });

  it("types nothing into another chat's box", async () => {
    const box = teams(other);
    const r = await fill("<p>Hi Maya</p>", "Hi Maya", ours, quick);
    expect(r.ok).toBe(false);
    expect(r.why).toMatch(/didn't open the reply's chat/);
    expect(typedIn(box)).toBe("");
  });

  // Teams as it is since late 2026: the address and the chat list don't say which chat is open, and
  // the Send button beside the box does.
  const withSend = (open) => {
    document.body.innerHTML = `
      <div data-tid="chat-pane-compose-message-footer">
        <div data-tid="ckeditor" contenteditable="true"></div>
        <button data-tid="sendMessageCommands-send" data-track-thread-id="${open}"></button>
      </div>`;
    return document.querySelector('[data-tid="ckeditor"]');
  };

  it("knows the chat from the Send button beside the box", async () => {
    const box = withSend(ours);
    document.execCommand = (c, _u, text) => c === "insertText" && ((box.textContent += text), true);
    expect(await fill("<p>Hi Maya</p>", "Hi Maya", ours, quick)).toEqual({ ok: true });
    expect(typedIn(box)).toBe("Hi Maya");
  });

  it("trusts the Send button over the address, which can still name the chat being opened", async () => {
    const box = withSend(other);
    history.replaceState(null, "", `/_#/l/chat/${encodeURIComponent(ours)}/conversations`);
    expect((await fill("<p>Hi Maya</p>", "Hi Maya", ours, quick)).ok).toBe(false);
    expect(typedIn(box)).toBe("");
  });

  it("types nothing when it isn't told the chat", async () => {
    const box = teams(ours);
    expect((await fill("<p>Hi</p>", "Hi", undefined, quick)).ok).toBe(false);
    expect(typedIn(box)).toBe("");
  });

  it("types into the reply's own chat, found by the chat list", async () => {
    const box = teams(ours);
    document.execCommand = (c, _u, text) => c === "insertText" && ((box.textContent += text), true);
    expect(await fill("<p>Hi Maya</p>", "Hi Maya", ours, quick)).toEqual({ ok: true });
    expect(typedIn(box)).toBe("Hi Maya");
  });

  it("knows the chat from the address, encoded or not", async () => {
    const box = teams(null);
    history.replaceState(null, "", `/_#/conversations/${encodeURIComponent(ours)}`);
    document.execCommand = (c, _u, text) => c === "insertText" && ((box.textContent += text), true);
    expect((await fill("<p>Hi</p>", "Hi", ours, quick)).ok).toBe(true);
  });

  it("keeps the gaps between paragraphs when Teams takes only typing", async () => {
    const box = teams(ours);
    // An editor that ignores a paste and inserted HTML, and takes typed text and line breaks.
    const did = [];
    document.execCommand = (c, _u, v) => {
      did.push(c);
      if (c === "insertText") box.textContent += v;
      else if (c === "insertLineBreak") box.textContent += "\n";
      else return false;
      return true;
    };
    const r = await fill("<p>Hi Maya</p><p>Thanks,<br>Lena</p>", "Hi Maya\n\nThanks,\nLena", ours, quick);
    expect(r.ok).toBe(true);
    expect(box.textContent).toBe("Hi Maya\n\nThanks,\nLena");
    expect(did).toContain("insertHTML");
    expect(did).not.toContain("insertParagraph");
  });
});
