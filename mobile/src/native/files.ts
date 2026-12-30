// Copyright © 2026 Wayne Davies. Free software under the GNU General Public License, version 3 or later.
// See LICENSE for the full text.
// SPDX-License-Identifier: GPL-3.0-or-later

// A note as a file, and handing it over, in the app. The same exports as ../files.ts, which is the
// prototype's.

import { invoke } from "@tauri-apps/api/core";
import * as web from "../files";
import { lookQuery, type PdfLook } from "../files";

export type { PdfLook } from "../files";

const android = /Android/.test(navigator.userAgent);

const base64 = (b: Blob) =>
  new Promise<string>((done, bad) => {
    const r = new FileReader();
    r.onload = () => done(String(r.result));
    r.onerror = () => bad(new Error("The file couldn’t be read."));
    r.readAsDataURL(b);
  });
const inlined = async (url: string, signal: AbortSignal) => base64(await (await fetch(url, { signal })).blob());

/** The laid-out page as one document that needs nothing else: its styles, fonts and pictures inside it,
 *  and no scripts. */
async function whole(d: Document, signal: AbortSignal): Promise<string> {
  // Only the fonts it used: the maths and code ones are most of the size.
  const used = new Set(
    [...d.fonts].filter((f) => f.status === "loaded").map((f) => `${f.family.replace(/["']/g, "")} ${f.weight} ${f.style}`),
  );
  const css: string[] = [];
  for (const sheet of d.styleSheets) {
    for (const rule of sheet.cssRules) {
      const font = rule as CSSFontFaceRule;
      if (rule.constructor.name !== "CSSFontFaceRule") {
        // An iPhone's printing takes its paper and footer from the app, and would add these to them.
        if (android || !/@page\b/.test(rule.cssText)) css.push(rule.cssText);
        continue;
      }
      const s = font.style;
      const name = `${s.getPropertyValue("font-family").replace(/["']/g, "")} ${s.getPropertyValue("font-weight") || "normal"} ${s.getPropertyValue("font-style") || "normal"}`;
      const url = /url\("?([^")]+\.woff2[^")]*)"?\)/.exec(font.cssText)?.[1];
      if (!url || !used.has(name)) continue;
      const data = await inlined(new URL(url, sheet.href ?? d.baseURI).toString(), signal);
      css.push(font.cssText.replace(/src:[^;]+;/, `src: url("${data}") format("woff2");`));
    }
  }
  const root = d.documentElement.cloneNode(true) as HTMLElement;
  root.querySelectorAll("script, link, style, iframe").forEach((e) => e.remove());
  const live = [...d.images];
  await Promise.all(
    [...root.querySelectorAll("img")].map(async (img, i) => {
      img.removeAttribute("srcset");
      try {
        if (!live[i].src.startsWith("data:")) img.src = await inlined(live[i].src, signal);
      } catch {
        // One it can't have is left out, as one that's missing is on the page.
        img.removeAttribute("src");
      }
    }),
  );
  // A drawing's pixels don't come with its element.
  const drawn = [...d.querySelectorAll("canvas")];
  root.querySelectorAll("canvas").forEach((c, i) => {
    const img = d.createElement("img");
    img.src = drawn[i].toDataURL();
    img.style.cssText = c.style.cssText;
    c.replaceWith(img);
  });
  const style = d.createElement("style");
  style.textContent = css.join("\n");
  root.querySelector("head")!.append(style);
  return `<!doctype html>${root.outerHTML}`;
}

const stopped = (signal: AbortSignal) => {
  if (signal.aborted) throw new DOMException("Not wanted any more.", "AbortError");
};

/** The note laid out in a page of its own (print.html), out of sight, then printed by the phone. */
export async function notePdf(path: string, title: string, c: PdfLook, signal: AbortSignal): Promise<Blob> {
  const frame = document.createElement("iframe");
  frame.setAttribute("aria-hidden", "true");
  frame.tabIndex = -1;
  // A4 less its half-inch margins.
  frame.style.cssText = `position: fixed; left: -4000px; top: 0; border: 0; width: ${c.landscape ? 1027 : 698}px; height: 1000px; visibility: hidden;`;
  frame.src = `print.html?${lookQuery(path, c)}`;
  document.body.append(frame);
  try {
    const till = Date.now() + 20_000;
    while (frame.contentDocument?.documentElement.dataset.ready === undefined) {
      stopped(signal);
      if (Date.now() > till) throw new Error("The note took too long to lay out. Try again.");
      await new Promise((r) => setTimeout(r, 50));
    }
    const html = await whole(frame.contentDocument, signal);
    stopped(signal);
    const pdf = await invoke<ArrayBuffer>("file_pdf", { html, title, landscape: c.landscape });
    return new Blob([pdf], { type: "application/pdf" });
  } finally {
    frame.remove();
  }
}

const hand = async (cmd: "file_share" | "file_save", file: File) =>
  invoke<void>(cmd, { name: file.name, mime: file.type, data: (await base64(file)).replace(/^[^,]*,/, "") });

/** Android's web view has no share of its own. */
export const canShare = (file: File) => android || web.canShare(file);
export async function shareFile(file: File, title: string): Promise<boolean> {
  if (!android) return web.shareFile(file, title);
  await hand("file_share", file);
  return true;
}

/** An iPhone saves from its share sheet (Save to Files). */
export const canSave = () => android;
export const saveFile = (file: File) => hand("file_save", file);
