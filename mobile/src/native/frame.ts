// Copyright © 2026 Wayne Davies. Free software under the GNU General Public License, version 3 or later.
// See LICENSE for the full text.
// SPDX-License-Identifier: GPL-3.0-or-later

// The screen the page is on, in the app. The same export as ../frame.ts, which is the prototype's.

import { nav, place } from "../../../src/nav";

/** What Android's bars and keyboard cover, in CSS pixels (BrainsteadNativePlugin.kt): its web view
 *  doesn't say so in env(safe-area-inset-*), nor make room for the keyboard. */
interface Insets {
  top(): number;
  bottom(): number;
  keyboard(): number;
}
const android = () => (window as unknown as { BrainsteadInsets?: Insets }).BrainsteadInsets;

/** Android's Back: closes what's open, else goes up a page, else to Today. False when there's nowhere
 *  to go back to, and Android puts the app away. */
function back(): boolean {
  const open = document.querySelector(".scrim, .m-scrim, [role=menu], [role=listbox], .m-find");
  if (open) {
    const at = open.contains(document.activeElement) ? document.activeElement! : (open.querySelector("input, button") ?? open);
    at.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    return true;
  }
  const ups = document.querySelectorAll<HTMLElement>("[data-back]");
  if (ups.length) {
    ups[ups.length - 1].click();
    return true;
  }
  // Setting up has no Today.
  if (!document.querySelector(".m-tabs") || place.get().place.screen === "today") return false;
  nav.go("today");
  return true;
}

/** Keeps the pages clear of the bars and above the keyboard (--m-top, --m-bottom, --m-keys). */
export function frame() {
  const root = document.documentElement;
  // An iPhone pushes the page up to show the box being typed in, though the page has already made room
  // for the keyboard. It does so after the keyboard is up too, when nothing changes size.
  const still = () => {
    const v = window.visualViewport;
    if (!android() && (window.scrollY || v?.offsetTop)) window.scrollTo(0, 0);
  };
  const fit = () => {
    const a = android();
    const v = window.visualViewport;
    const keys = a ? a.keyboard() : v ? Math.max(0, window.innerHeight - v.height) : 0;
    // Under this, it's a bar going away, not a keyboard.
    const open = keys > 80;
    root.toggleAttribute("data-keys", open);
    root.style.setProperty("--m-keys", `${open ? keys : 0}px`);
    if (a) root.style.setProperty("--m-top", `${a.top()}px`);
    if (open) root.style.setProperty("--m-bottom", "0px");
    else if (a) root.style.setProperty("--m-bottom", `${a.bottom()}px`);
    else root.style.removeProperty("--m-bottom");
    still();
    // What's typed in stays in sight in the shorter page.
    if (open) requestAnimationFrame(() => document.activeElement?.scrollIntoView({ block: "nearest" }));
  };
  fit();
  (window as unknown as { brainsteadBack?: () => boolean }).brainsteadBack = back;
  window.addEventListener("brainstead-insets", fit);
  window.visualViewport?.addEventListener("resize", fit);
  window.visualViewport?.addEventListener("scroll", still);
  window.addEventListener("scroll", still);
}
