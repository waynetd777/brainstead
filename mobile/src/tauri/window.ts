// Copyright © 2026 Wayne Davies. Free software under the GNU General Public License, version 3 or later.
// See LICENSE for the full text.
// SPDX-License-Identifier: GPL-3.0-or-later

// `@tauri-apps/api/window` for the prototype: only so the desktop's modules load.

const nothing = new Proxy({}, { get: () => () => Promise.resolve(() => {}) }) as Record<string, (...a: unknown[]) => Promise<() => void>>;
export const getCurrentWindow = () => nothing;
export class LogicalSize {}
