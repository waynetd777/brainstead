// Copyright © 2026 Wayne Davies. Free software under the GNU General Public License, version 3 or later.
// See LICENSE for the full text.
// SPDX-License-Identifier: GPL-3.0-or-later

// The ? on every screen: the phone guide (docs/mobile.md) as folds, one open at a time, starting at
// the screen's own. The same text as the docs, so the two can't drift apart.

import { useEffect, useRef, useState } from "react";
import guide from "../../docs/mobile.md?raw";
// The desktop's, which the phone app's always matches (tools/bump_version.py).
import { version } from "../../package.json";
import { Icon } from "../../src/icons";
import { sections } from "./guide";
import { Sheet } from "./Sheet";

const SECTIONS = sections(guide);

const bold = (text: string) => text.split(/\*\*([^*]+)\*\*/).map((part, i) => (i % 2 ? <b key={i}>{part}</b> : part));

function HelpSheet({ at, onClose }: { at: string; onClose: () => void }) {
  const [open, setOpen] = useState<string | null>(at);
  const box = useRef<HTMLDivElement>(null);
  // The open one is brought into view, as another closing above it would carry it off.
  useEffect(() => {
    box.current?.querySelector('[aria-expanded="true"]')?.closest("section")?.scrollIntoView({ block: "nearest" });
  }, [open]);
  return (
    <Sheet label="Help" onClose={onClose}>
      <h2 className="m-sheettitle">Help</h2>
      <div className="m-help" ref={box}>
        {SECTIONS.map((s) => {
          const on = open === s.title;
          return (
            <section key={s.title}>
              <h3>
                <button
                  type="button"
                  aria-expanded={on}
                  title={on ? `Close ${s.title}` : `Read about ${s.title}`}
                  onClick={() => setOpen(on ? null : s.title)}
                >
                  {s.title}
                  <Icon name="chevright" size={18} />
                </button>
              </h3>
              {on && (
                <ul>
                  {s.lines.map((l) => (
                    <li key={l}>{bold(l)}</li>
                  ))}
                </ul>
              )}
            </section>
          );
        })}
      </div>
      <p className="m-version">Brainstead {version}</p>
    </Sheet>
  );
}

/** `at` is the title of the guide's section for this screen. */
export function HelpButton({ at }: { at: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className="m-helpbtn" aria-label="Help" title="Help with this screen" onClick={() => setOpen(true)}>
        ?
      </button>
      {open && <HelpSheet at={at} onClose={() => setOpen(false)} />}
    </>
  );
}
