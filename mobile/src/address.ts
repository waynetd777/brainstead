// Copyright © 2026 Wayne Davies. Free software under the GNU General Public License, version 3 or later.
// See LICENSE for the full text.
// SPDX-License-Identifier: GPL-3.0-or-later

/** The port the computer listens on, for an address typed in. */
export const PORT = 47617;

/** An address as the computer shows it: with its port when that isn't the usual one. */
export function addressOf(typed: string): { host: string; port: number } {
  const [host, port] = typed.trim().split(":");
  return { host, port: Number(port) || PORT };
}
