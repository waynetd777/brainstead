// Copyright © 2026 Wayne Davies. Free software under the GNU General Public License, version 3 or later.
// See LICENSE for the full text.
// SPDX-License-Identifier: GPL-3.0-or-later

import { Fragment, useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { api, FileSummary, SearchResults } from "../../src/api";
import { Icon } from "../../src/icons";
import { iconizeEmoji } from "../../src/md/fieldEmoji";
import { dropLeadingHeading, plainSegments } from "../../src/md/plainText";
import { openDoc } from "../../src/nav";
import { lastSeen, useVaultVersion } from "../../src/state";
import { ago, LAYER_LABEL, useDebounced } from "../../src/ui";
import { said } from "./lab";
import { Loading } from "./Loading";

const RECENT = 30;
const SEEN = "m-recent";

/** Search, and the notes changed most recently until something is typed. */
export function SearchPage({ asked }: { asked?: string }) {
  const [text, setText] = useState(asked ?? "");
  const q = useDebounced(text.trim());
  const v = useVaultVersion();
  const [found, setFound] = useState<{ q: string; r: SearchResults } | null>(null);
  const [recent, setRecent] = useState<FileSummary[] | null>(() => lastSeen.get(SEEN));
  const [failed, setFailed] = useState<string | null>(null);
  useEffect(() => {
    if (asked !== undefined) setText(asked);
  }, [asked]);
  useEffect(() => {
    let live = true;
    const go = q
      ? api.search(q, [], 60).then((r) => live && setFound({ q, r }))
      : // Only these, not the whole list: that's seconds on a slow phone.
        invoke<FileSummary[]>("files_list", { layer: null, recent: RECENT }).then((r) => live && setRecent(lastSeen.set(SEEN, r)));
    go.then(() => live && setFailed(null)).catch((e) => live && setFailed(said(e)));
    return () => {
      live = false;
    };
  }, [q, v]);
  return (
    <>
      <div className="m-search">
        <Icon name="search" size={18} />
        <input
          type="search"
          aria-label="Search your notes"
          placeholder="Search your notes"
          enterKeyHint="search"
          autoCapitalize="off"
          autoCorrect="off"
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
        {text && (
          <button type="button" className="m-icon" aria-label="Clear" title="Clear the search" onClick={() => setText("")}>
            <Icon name="x" size={18} />
          </button>
        )}
      </div>
      {failed && <p className="m-empty">{failed}</p>}
      {!failed && (q ? found?.q !== q : !recent) && <Loading what={q ? "Searching…" : "Loading…"} />}
      {!failed && q && found && (
        <>
          <h3 className="m-band" role="status">
            {found.r.total === 0
              ? `Nothing for “${found.q}”`
              : found.r.total === 1
                ? "1 note"
                : `${found.r.total.toLocaleString("en-GB")} notes`}
          </h3>
          <ul className="m-rows">
            {found.r.hits.map((h) => (
              <li key={h.file.path}>
                <button type="button" className="m-hit" title={`Open ${h.file.title}`} onClick={() => openDoc(h.file.path, { q: found.q })}>
                  <b>{h.file.title}</b>
                  <span>
                    <em>
                      {dropLeadingHeading(plainSegments(h.snippet), h.heading).map((s, i) =>
                        s.hit ? <mark key={i}>{s.text}</mark> : <Fragment key={i}>{iconizeEmoji(s.text)}</Fragment>,
                      )}
                    </em>
                  </span>
                  <small>
                    {LAYER_LABEL[h.file.layer]}
                    {h.file.date ? ` · ${h.file.date}` : ""}
                  </small>
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
      {!failed && !q && recent && (
        <>
          <h3 className="m-band">Changed recently</h3>
          <ul className="m-rows">
            {recent.map((f) => (
              <li key={f.path}>
                <button type="button" className="m-hit" title={`Open ${f.title}`} onClick={() => openDoc(f.path)}>
                  <b>{f.title}</b>
                  <small>
                    {LAYER_LABEL[f.layer]} · {ago(f.mtime)}
                  </small>
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
    </>
  );
}
