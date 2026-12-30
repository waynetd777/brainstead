// Copyright © 2026 Wayne Davies. Free software under the GNU General Public License, version 3 or later.
// See LICENSE for the full text.
// SPDX-License-Identifier: GPL-3.0-or-later

// `@tauri-apps/api/event` for the prototype: the server sends no events (channel.ts tells the frames).

export type UnlistenFn = () => void;
export const listen = (..._: unknown[]): Promise<UnlistenFn> => Promise.resolve(() => {});
export const emit = (..._: unknown[]): Promise<void> => Promise.resolve();
