// Copyright © 2026 Wayne Davies. Free software under the GNU General Public License, version 3 or later.
// See LICENSE for the full text.
// SPDX-License-Identifier: GPL-3.0-or-later

import { useEffect, useRef, useState } from "react";
import { api, Doc } from "../../src/api";
import { HelpButton } from "./Help";
import { Icon } from "../../src/icons";
import { Markdown } from "../../src/md/Markdown";
import { headingSlug } from "../../src/md/plugins";
import { nav, openDoc, Place } from "../../src/nav";
import { useVaultVersion } from "../../src/state";
import { noteOpened, setBookmark, useBookmarks } from "./bookmarks";
import { say } from "./channel";
import { FindInNote } from "./FindInNote";
import { said } from "./lab";
import { Loading } from "./Loading";
import { ShareSheet } from "./Share";
import { tick } from "./tasks";

/** How many of the notes that link here are listed at first. */
const LINKS = 20;

/** A note to read. Its tasks can be ticked; nothing else about it changes here. */
export function Note({ at, back }: { at: Place; back: boolean }) {
  const path = at.path!;
  const [doc, setDoc] = useState<Doc | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const v = useVaultVersion();
  const page = useRef<HTMLDivElement>(null);
  /** The note being searched: another one opened closes the bar. */
  const [finding, setFinding] = useState<string | null>(null);
  const [sharing, setSharing] = useState<string | null>(null);
  /** The note whose whole Linked from list is asked for. */
  const [allLinks, setAllLinks] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    api
      .docRead(path)
      .then((d) => {
        if (!live) return;
        setDoc(d);
        setFailed(null);
      })
      .catch((e) => live && setFailed(said(e)));
    return () => {
      live = false;
    };
  }, [path, v]);
  const shown = doc?.meta.summary.path === path ? doc : null;
  const title = shown?.meta.summary.title ?? path.split("/").pop()!.replace(/\.md$/, "");
  const ready = !!shown;
  const marks = useBookmarks().all;
  const marked = !!marks?.some((b) => b.path === path);
  const links = shown?.meta.backlinks ?? [];
  const text = /\.(md|txt)$/i.test(path);
  const readable = ready && !failed && text;
  // A tablet's keyboard, as on the desktop.
  useEffect(() => {
    if (!readable) return;
    const key = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() !== "f" || !(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey) return;
      e.preventDefault();
      setFinding(path);
    };
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  }, [path, readable]);
  useEffect(() => {
    if (ready) noteOpened(path);
  }, [path, ready]);
  useEffect(() => {
    if (ready) say({ type: "target", target: { path, name: title } });
  }, [path, ready, title]);
  // To the heading or block a link names; otherwise to the top of a note just opened.
  const line = at.lines?.[0];
  /** How far a long note is drawn: it comes a part at a time. */
  const [drawn, setDrawn] = useState({ path, parts: 0, all: false });
  const now = drawn.path === path ? drawn : { path, parts: 0, all: false };
  /** The place asked for, once it's been gone to: what's drawn after doesn't move the page again. */
  const went = useRef<string | null>(null);
  useEffect(() => {
    if (!ready || line) return;
    const a = at.anchor;
    const el = a ? document.getElementById(a.startsWith("^") ? a : headingSlug(a.split("#").pop()!)) : null;
    const want = `${path}#${a ?? ""}`;
    if (went.current === want) return;
    if (el) el.scrollIntoView({ block: "start" });
    else if (now.parts < 2) page.current?.scrollTo({ top: 0 });
    // A heading further down isn't there yet.
    if (el || !a || now.all) went.current = want;
  }, [path, at.anchor, line, ready, now.parts, now.all]);
  // Or to the task it was opened for, marked (below, by a style: the note redraws its own lines).
  const row = line && shown ? shown.content.split(/\r?\n/).indexOf(line) : -1;
  useEffect(() => {
    const want = `${path}:${line}`;
    if (went.current === want) return;
    const el = page.current;
    const li = row < 0 ? null : el?.querySelector<HTMLElement>(`li[data-line="${row}"]`);
    if (!el || !li) return;
    went.current = want;
    const [r, box] = [li.getBoundingClientRect(), el.getBoundingClientRect()];
    if (r.top < box.top || r.bottom > box.bottom) li.scrollIntoView({ block: "center" });
  }, [path, line, row, now.parts]);
  return (
    <article className="m-note" aria-label={title}>
      <header className="m-notebar">
        {back && (
          <button type="button" className="m-icon" data-back aria-label="Back" title="Back" onClick={() => nav.back()}>
            <Icon name="back" size={24} />
          </button>
        )}
        <b>{title}</b>
        {ready && !failed && marks && (
          <button
            type="button"
            className="m-icon m-mark"
            aria-label={marked ? "Remove the bookmark" : "Bookmark"}
            aria-pressed={marked}
            title={marked ? "Bookmarked: tap to remove" : "Bookmark this note"}
            onClick={() => void setBookmark({ path }, !marked)}
          >
            <Icon name="pin" size={22} />
          </button>
        )}
        {readable && (
          <button
            type="button"
            className="m-icon m-findbtn"
            aria-label="Find in this note"
            aria-pressed={finding === path}
            title="Find in this note"
            onClick={() => setFinding(finding === path ? null : path)}
          >
            <Icon name="search" size={22} />
          </button>
        )}
        {readable && (
          <button
            type="button"
            className="m-icon"
            aria-label="Share this note"
            title="Share this note as a PDF or markdown"
            onClick={() => setSharing(path)}
          >
            <Icon name="share" size={22} />
          </button>
        )}
        <HelpButton at="Notes" />
      </header>
      {shown && sharing === path && <ShareSheet path={path} title={title} content={shown.content} onClose={() => setSharing(null)} />}
      {readable && finding === path && <FindInNote key={path} page={page} onClose={() => setFinding(null)} />}
      {row >= 0 && <style>{`.m-note li[data-line="${row}"] { border-radius: 8px; background: var(--accent-soft); }`}</style>}
      <div className="m-scroll" ref={page}>
        {failed && <p className="m-empty">{failed}</p>}
        {!shown && !failed && <Loading what="Opening…" />}
        {shown && !failed && (
          <>
            {text ? (
              <Markdown
                content={shown.content}
                path={path}
                root={shown.root}
                q={at.q}
                gradual
                onDrawn={(all) => setDrawn((d) => ({ path, parts: d.path === path ? d.parts + 1 : 1, all }))}
                onTick={(line, done) => {
                  const raw = shown.content.split(/\r?\n/)[line];
                  if (raw !== undefined) void tick({ path, line, lineText: raw }, done);
                }}
              />
            ) : (
              <p className="m-empty">This kind of file can’t be shown on the phone yet.</p>
            )}
            {text && !now.all && <Loading what="Loading the rest…" />}
            {(now.all || !text) && links.length > 0 && (
              <section className="m-links">
                <h3 className="m-band">Linked from</h3>
                <ul className="m-rows">
                  {(allLinks === path ? links : links.slice(0, LINKS)).map((b) => (
                    <li key={b.path}>
                      <button type="button" className="m-notelink" title={`Open ${b.title}`} onClick={() => openDoc(b.path)}>
                        <Icon name={b.layer === "wiki" ? "wiki" : "note"} size={18} />
                        <span>{b.title}</span>
                        <Icon name="chevright" size={16} />
                      </button>
                    </li>
                  ))}
                </ul>
                {links.length > LINKS && allLinks !== path && (
                  <button
                    type="button"
                    className="btn ghost m-more"
                    title="Show every note that links here"
                    onClick={() => setAllLinks(path)}
                  >
                    Show all {links.length.toLocaleString("en-GB")}
                  </button>
                )}
              </section>
            )}
          </>
        )}
      </div>
    </article>
  );
}
