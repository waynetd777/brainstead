// Copyright © 2026 Wayne Davies. Free software under the GNU General Public License, version 3 or later.
// See LICENSE for the full text.
// SPDX-License-Identifier: GPL-3.0-or-later

// `@tauri-apps/api/webview` for the prototype: no files are dropped on it.

export const getCurrentWebview = () => ({ onDragDropEvent: () => Promise.resolve(() => {}) });
