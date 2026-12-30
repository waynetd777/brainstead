// Copyright © 2026 Wayne Davies. Free software under the GNU General Public License, version 3 or later.
// See LICENSE for the full text.
// SPDX-License-Identifier: GPL-3.0-or-later

// `@tauri-apps/api/webviewWindow` for the prototype: the browser zooms its own pages.

export const getCurrentWebviewWindow = () => ({ setZoom: () => Promise.resolve() });
