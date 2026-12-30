// Copyright © 2026 Wayne Davies. Free software under the GNU General Public License, version 3 or later.
// See LICENSE for the full text.
// SPDX-License-Identifier: GPL-3.0-or-later

// `@tauri-apps/plugin-dialog` for the prototype: nothing here opens the system's own dialogs.

export const open = () => Promise.resolve(null);
export const save = () => Promise.resolve(null);
export const ask = () => Promise.resolve(false);
export const confirm = () => Promise.resolve(false);
export const message = () => Promise.resolve();
