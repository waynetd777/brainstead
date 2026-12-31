// Copyright © 2026 Wayne Davies. Free software under the GNU General Public License, version 3 or later.
// See LICENSE for the full text.
// SPDX-License-Identifier: GPL-3.0-or-later

export interface Section {
  title: string;
  lines: string[];
}

/** The phone guide's ## sections (docs/mobile.md), each with its - lines. The rest is for the docs. */
export function sections(md: string): Section[] {
  const out: Section[] = [];
  for (const line of md.split(/\r?\n/)) {
    if (line.startsWith("## ")) out.push({ title: line.slice(3), lines: [] });
    else if (line.startsWith("- ")) out.at(-1)?.lines.push(line.slice(2));
  }
  return out;
}
