// Copyright © 2026 Wayne Davies. Free software under the GNU General Public License, version 3 or later.
// See LICENSE for the full text.
// SPDX-License-Identifier: GPL-3.0-or-later

// What another app shared, as the words of a capture. The iPhone's own panel does the same
// (gen/apple/Share/ShareController.swift).

/** A link alone takes its page's name; anything else is left as it is. */
export function sharedText(title: string, text: string): string {
  const [name, said] = [title.replace(/\s+/g, " ").trim(), text.trim()];
  if (!said) return name;
  if (!name || name.includes(said) || !/^https?:\/\/\S+$/.test(said)) return said;
  const link = said.replace(/[()]/g, (c) => (c === "(" ? "%28" : "%29"));
  return `[${name.replace(/\[/g, "(").replace(/\]/g, ")")}](${link})`;
}
