// Copyright © 2026 Wayne Davies. Free software under the GNU General Public License, version 3 or later.
// See LICENSE for the full text.
// SPDX-License-Identifier: GPL-3.0-or-later

// Pairing a phone or tablet with the computer, played out between the prototype's frames: nothing is
// encrypted or found on a network here. The steps are the sibling apps': find the computer on the
// Wi-Fi, then type the code it shows.

import { Store, useStore } from "../../src/store";

export type Kind = "phone" | "tablet";
/** removed: taken off on the computer, which the device finds out when it next tries. */
type Link = "paired" | "removed" | null;

export interface Pairing {
  phone: Link;
  tablet: Link;
  /** The code the computer is showing. */
  code: { digits: string; until: number } | null;
}

const KEY = "mobile-prototype-pairing";
export const PAIRED: Pairing = { phone: "paired", tablet: "paired", code: null };
export const UNPAIRED: Pairing = { phone: null, tablet: null, code: null };
export const CODE_MS = 2 * 60_000;

export const COMPUTER = "Maya’s MacBook";
export const DEVICE: Record<Kind, string> = { phone: "Maya’s phone", tablet: "Maya’s tablet" };

function read(): Pairing {
  try {
    return { ...PAIRED, ...(JSON.parse(localStorage.getItem(KEY) ?? "{}") as Partial<Pairing>) };
  } catch {
    return PAIRED;
  }
}

const pairing = new Store<Pairing>(read());
export const usePairing = () => useStore(pairing);
// The other frames' changes.
addEventListener("storage", (e) => {
  if (e.key === KEY) pairing.set(read());
});

export function setPairing(p: Partial<Pairing>) {
  const next = { ...read(), ...p };
  localStorage.setItem(KEY, JSON.stringify(next));
  pairing.set(next);
}

export const newCode = () =>
  setPairing({ code: { digits: String(Math.floor(Math.random() * 1_000_000)).padStart(6, "0"), until: Date.now() + CODE_MS } });

/** Whether `digits` is the code the computer is showing now. */
export function rightCode(digits: string): boolean {
  const c = read().code;
  return !!c && c.digits === digits && Date.now() < c.until;
}

/** Which one this frame is. */
export const thisKind = (): Kind => (["tablet", "upright"].includes(document.documentElement.dataset.device ?? "") ? "tablet" : "phone");
