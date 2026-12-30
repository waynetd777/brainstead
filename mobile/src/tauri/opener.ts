// Copyright © 2026 Wayne Davies. Free software under the GNU General Public License, version 3 or later.
// See LICENSE for the full text.
// SPDX-License-Identifier: GPL-3.0-or-later

// `@tauri-apps/plugin-opener` for the prototype.

export const openUrl = (url: string): Promise<void> => {
  window.open(url, "_blank", "noopener,noreferrer");
  return Promise.resolve();
};
const no = () => Promise.reject(new Error("Not in the prototype."));
export const openPath = no;
export const revealItemInDir = no;
