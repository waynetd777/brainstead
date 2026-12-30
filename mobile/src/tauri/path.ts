// Copyright © 2026 Wayne Davies. Free software under the GNU General Public License, version 3 or later.
// See LICENSE for the full text.
// SPDX-License-Identifier: GPL-3.0-or-later

// `@tauri-apps/api/path` for the prototype.

export const homeDir = () => Promise.resolve("/");
export const downloadDir = homeDir;
export const join = (...p: string[]) => Promise.resolve(p.join("/"));
