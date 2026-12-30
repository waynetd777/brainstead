// Copyright © 2026 Wayne Davies. Free software under the GNU General Public License, version 3 or later.
// See LICENSE for the full text.
// SPDX-License-Identifier: GPL-3.0-or-later

// The screen the page is on. This is the prototype's; the app's is native/frame.ts, with the same export.

/** Which device the frame draws, for the room its notch and home bar take. A real one says so itself. */
export function frame() {
  document.documentElement.dataset.device = new URLSearchParams(location.search).get("device") ?? "";
}
