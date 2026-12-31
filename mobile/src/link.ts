// Copyright © 2026 Wayne Davies. Free software under the GNU General Public License, version 3 or later.
// See LICENSE for the full text.
// SPDX-License-Identifier: GPL-3.0-or-later

// Pairing with the computer, as the pages use it. This is the prototype's, which only acts it out
// (pairing.ts); the app's is native/link.ts, with the same exports.

import { COMPUTER, rightCode, setPairing, thisKind, usePairing } from "./pairing";

import { PORT } from "./address";

export { thisKind } from "./pairing";

export interface Found {
  name: string;
  host: string;
  port: number;
}

const after = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** "removed": taken off on the computer. */
export const useLinked = () => usePairing()[thisKind()];
export const useComputer = () => COMPUTER;

export async function find(): Promise<Found[]> {
  await after(1400);
  return [{ name: COMPUTER, host: "192.168.1.20", port: PORT }];
}

/** Pairs with the code showing. Says why when it can't. */
export function pair(_: Found, code: string): Promise<void> {
  if (!rightCode(code)) return Promise.reject(new Error("That isn’t the code showing now. Check it, or show a new one on your computer."));
  setPairing({ code: null });
  return Promise.resolve();
}

/** Where the paired computer is now, typed in: some networks hide it. Says why when it isn't there. */
export async function moveTo(_: { host: string; port: number }): Promise<void> {
  await after(600);
}

/** The first copy; `on` gets how far it is, of 100. */
export async function firstCopy(on: (part: number) => void) {
  for (let n = 0; n <= 100; n += 4) {
    on(n);
    await after(110);
  }
}

/** Setting up is over. */
export const start = () => setPairing({ [thisKind()]: "paired" });

/** Forgets the computer, and the copy of the notes with it. */
export function unpair(): Promise<void> {
  setPairing({ [thisKind()]: null });
  return Promise.resolve();
}
/** The computer forgot this device: set up again. */
export const pairAgain = unpair;
