// Copyright © 2026 Wayne Davies. Free software under the GNU General Public License, version 3 or later.
// See LICENSE for the full text.
// SPDX-License-Identifier: GPL-3.0-or-later

// A long note cut into parts that draw the same apart as together, so it can be drawn a part at a
// time (src/md/Markdown.tsx), and a change to one part draws only that part again.

/** How much of a note makes a part, in characters, before the next place it can be cut. */
export const PART_CHARS = 4_000;

export interface Part {
  text: string;
  /** Its first line, 0-based in the text it was cut from. */
  line: number;
}

const FENCE = /^((?:[ \t>]|[-*+][ \t]|\d+[.)][ \t])*)(`{3,}|~{3,})(.*)$/;
const HEADING = /^#{1,6}(?:[ \t]|$)/;
/** Starts a paragraph of its own: nothing that could carry on a list, a quote, a table or a code block. */
const PLAIN = /^(?![-*+][ \t]|\d+[.)](?:[ \t]|$)|[-*+]$)[^\s>|<$~`]/;
/** Raw HTML left open carries on past blank lines, so nothing inside it is cut. */
const TAG = /<(\/?)([a-z][a-z0-9-]*)\b[^<>]*?(\/?)>/gi;
const VOID = new Set(["br", "hr", "img", "input", "wbr", "col", "source", "area", "base", "embed", "link", "meta", "track", "param"]);
/** `[name]: address` and footnotes are used from anywhere in the note. */
const SHARED = /^[ \t>]{0,6}\[[^\]\n]+\]:|\[\^[^\]\s]+\]/m;

/** `md` in parts of about `size` characters, which together are `md` exactly. One part when it's
 *  short, or when anything in it reaches across the note. */
export function splitParts(md: string, size = PART_CHARS): Part[] {
  if (md.length <= size || SHARED.test(md)) return [{ text: md, line: 0 }];
  const lines = md.split("\n");
  const out: Part[] = [];
  let from = 0;
  let chars = 0;
  let fence: { mark: string; inside: string } | null = null;
  /** Something it can't be sure of: the rest is one part. */
  let unsure = false;
  let maths = false;
  let comment = false;
  const open: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i].replace(/\r$/, "");
    const clear = !unsure && !fence && !maths && !comment && !open.length;
    const blank = i > 0 && !lines[i - 1].trim();
    if (clear && i > from && chars >= size && blank && (HEADING.test(l) || PLAIN.test(l))) {
      out.push({ text: `${lines.slice(from, i).join("\n")}\n`, line: from });
      from = i;
      chars = 0;
    }
    chars += lines[i].length + 1;
    const f = FENCE.exec(l);
    // One in a quote ends with the quote, if not before.
    if (fence?.inside.startsWith(">") && !l.startsWith(">")) fence = null;
    if (fence) {
      if (f && f[2][0] === fence.mark[0] && f[2].length >= fence.mark.length && !f[3].trim()) fence = null;
      // One in a list would end with the list: whether it's in one takes more than this to know.
      else if (fence.inside && !fence.inside.startsWith(">") && /^\S/.test(l)) unsure = true;
      continue;
    }
    if (f && !(f[2][0] === "`" && f[3].includes("`"))) {
      fence = { mark: f[2], inside: f[1] };
      continue;
    }
    // Code within the line is only text.
    const t = l.replace(/(`+)(?!`)[\s\S]*?[^`]\1(?!`)/g, "");
    if ((t.match(/\$\$/g)?.length ?? 0) % 2) maths = !maths;
    if (comment ? t.includes("-->") : t.lastIndexOf("<!--") > t.lastIndexOf("-->")) comment = !comment;
    for (const [, close, tag, self] of t.matchAll(TAG)) {
      const name = tag.toLowerCase();
      if (self || VOID.has(name)) continue;
      if (!close) open.push(name);
      else if (open.includes(name)) open.length = open.lastIndexOf(name);
    }
  }
  out.push({ text: lines.slice(from).join("\n"), line: from });
  return out;
}
