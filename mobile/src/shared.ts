// Copyright © 2026 Wayne Davies. Free software under the GNU General Public License, version 3 or later.
// See LICENSE for the full text.
// SPDX-License-Identifier: GPL-3.0-or-later

// What other apps share to Brainstead. The prototype is given nothing; the app's is native/shared.ts, with
// the same export.

/** `open` gets words to put in the Capture sheet. Returns how to stop. */
export const followShared =
  (_open: (text: string) => void): (() => void) =>
  () => {};
