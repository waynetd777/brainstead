// Copyright © 2026 Wayne Davies. Free software under the GNU General Public License, version 3 or later.
// See LICENSE for the full text.
// SPDX-License-Identifier: GPL-3.0-or-later

// The app's lock. The prototype has none; the app's is native/lock.ts, with the same exports.

export interface Lock {
  on: boolean;
  /** What the device asks for: "Face ID", "passcode", "fingerprint or PIN". Null when it has no
   *  passcode of its own, so there's nothing to ask for. */
  by: string | null;
}

export const readLock = (): Promise<Lock | null> => Promise.resolve(null);
export const setLock = (_: boolean): Promise<Lock | null> => Promise.resolve(null);
