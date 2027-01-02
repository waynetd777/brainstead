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
import { openedLately, setBookmark, useBookmarks } from "./bookmarks";
import { said } from "./lab";
import { Loading } from "./Loading";

/** How many of each are shown. */
const OPENED = 10;
const CHANGED = 20;
const SEEN = "m-recent";
interface Recent {
  opened: FileSummary[];
  changed: FileSummary[];
}

type Side = "recent" | "bookmarks";
const SIDE = "brainstead-mobile-search";

/** Search, and until something is typed, the notes opened and changed lately or the bookmarks. */
export function SearchPage({ asked }: { asked?: string }) {
  const [text, setText] = useState(asked ?? "");
  const q = useDebounced(text.trim());
  const v = useVaultVersion();
  const [found, setFound] = useState<{ q: string; r: SearchResults } | null>(null);
  const [side, setSide] = useState<Side>(() => (localStorage.getItem(SIDE) === "bookmarks" ? "bookmarks" : "recent"));
  const turn = (to: Side) => {
    setSide(to);
    localStorage.setItem(SIDE, to);
  };
  const [failed, setFailed] = useState<string | null>(null);
  useEffect(() => {
    if (asked !== undefined) setText(asked);
  }, [asked]);
  useEffect(() => {
    if (!q) return setFailed(null);
    let live = true;
    api
      .search(q, [], 60)
      .then((r) => {
        if (!live) return;
        setFound({ q, r });
        setFailed(null);
      })
      .catch((e) => live && setFailed(said(e)));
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
      {!failed && q && found?.q !== q && <Loading what="Searching…" />}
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
      {!q && (
        <>
          <div className="m-seg m-sides" role="group" aria-label="Show">
            <button
              type="button"
              aria-pressed={side === "recent"}
              title="Show notes opened or changed lately"
              onClick={() => turn("recent")}
            >
              Recent
            </button>
            <button type="button" aria-pressed={side === "bookmarks"} title="Show your bookmarks" onClick={() => turn("bookmarks")}>
              Bookmarks
            </button>
          </div>
          {side === "bookmarks" ? <Bookmarks /> : <RecentNotes />}
        </>
      )}
    </>
  );
}

/** The notes opened here lately, then the others changed lately. */
function RecentNotes() {
  const v = useVaultVersion();
  const [recent, setRecent] = useState<Recent | null>(() => lastSeen.get(SEEN));
  const [failed, setFailed] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    // Only these, not the whole list of files: that's a while on a slow phone.
    invoke<Recent>("files_recent", { opened: openedLately(), changed: CHANGED })
      .then((r) => {
        if (!live) return;
        setRecent(lastSeen.set(SEEN, r));
        setFailed(null);
      })
      .catch((e) => live && setFailed(said(e)));
    return () => {
      live = false;
    };
  }, [v]);
  if (failed) return <p className="m-empty">{failed}</p>;
  if (!recent) return <Loading what="Loading…" />;
  return (
    <>
      <Files name="Opened recently" files={recent.opened.slice(0, OPENED)} />
      <Files name="Changed recently" files={recent.changed} when />
    </>
  );
}

function Files({ name, files, when }: { name: string; files: FileSummary[]; when?: boolean }) {
  if (!files.length) return null;
  return (
    <>
      <h3 className="m-band">{name}</h3>
      <ul className="m-rows">
        {files.map((f) => (
          <li key={f.path}>
            <button type="button" className="m-hit" title={`Open ${f.title}`} onClick={() => openDoc(f.path)}>
              <b>{f.title}</b>
              <small>
                {LAYER_LABEL[f.layer]}
                {when && ` · ${ago(f.mtime)}`}
              </small>
            </button>
          </li>
        ))}
      </ul>
    </>
  );
}

/** As the desktop's sidebar lists them (src/Sidebar.tsx). */
function Bookmarks() {
  const { all, failed } = useBookmarks();
  if (failed) return <p className="m-empty">{failed}</p>;
  if (!all) return <Loading what="Loading…" />;
  if (!all.length) return <p className="m-empty">No bookmarks yet. Open a note and tap the pin at the top to keep it here.</p>;
  return (
    <ul className="m-rows m-marks">
      {all.map((b) => (
        <li key={b.target}>
          <button
            type="button"
            className="m-notelink"
            disabled={!b.path}
            title={b.path ? `Open ${b.title}` : b.away ? "On your computer" : "No note has this name"}
            onClick={() => b.path && openDoc(b.path)}
          >
            <Icon name="pin" size={18} />
            <span>
              {b.title}
              {!b.path && <small>{b.away ? "On your computer" : "Renamed or deleted"}</small>}
            </span>
          </button>
          <button
            type="button"
            className="m-icon"
            aria-label={`Remove the bookmark for ${b.title}`}
            title="Remove the bookmark; the note stays"
            onClick={() => void setBookmark({ target: b.target }, false)}
          >
            <Icon name="x" size={18} />
          </button>
        </li>
      ))}
    </ul>
  );
}
