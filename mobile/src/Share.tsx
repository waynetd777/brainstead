// Copyright © 2026 Wayne Davies. Free software under the GNU General Public License, version 3 or later.
// See LICENSE for the full text.
// SPDX-License-Identifier: GPL-3.0-or-later

// Handing a note over, as its markdown or as a PDF in one of the desktop's looks. The file is made
// before Share is pressed: WebKit refuses a share that doesn't come straight from the tap.

import { useEffect, useRef, useState } from "react";
import { DOC_ACCENTS, DOC_STYLES } from "../../src/docLook";
import { Icon } from "../../src/icons";
import { LookPicker } from "../../src/LookPicker";
import { toast } from "../../src/Toast";
import { said } from "./lab";
import { Sheet } from "./Sheet";

interface Choice {
  as: "pdf" | "markdown";
  style: string;
  accent: string;
  landscape: boolean;
}

const KEY = "mobile-share";
/** What was chosen last time. */
function last(): Choice {
  const first: Choice = { as: "pdf", style: DOC_STYLES[0][0], accent: DOC_ACCENTS[0][0], landscape: false };
  try {
    return { ...first, ...(JSON.parse(localStorage.getItem(KEY) ?? "{}") as Partial<Choice>) };
  } catch {
    return first;
  }
}

const fileName = (title: string, ending: string) => `${title.replace(/[\\/:*?"<>|]/g, "").trim() || "Note"}.${ending}`;

async function makePdf(path: string, title: string, c: Choice, signal: AbortSignal): Promise<File> {
  const ask = new URLSearchParams({ path, style: c.style, accent: c.accent, ...(c.landscape ? { landscape: "1" } : {}) });
  const r = await fetch(`/pdf?${ask}`, { headers: { "X-Brainstead-Mobile": "1" }, signal });
  if (!r.ok) throw new Error(await r.text());
  return new File([await r.blob()], fileName(title, "pdf"), { type: "application/pdf" });
}

function save(file: File) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(file);
  a.download = file.name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
}

/** The most pages drawn; the PDF has them all. */
const SHOWN = 12;

/** The PDF's own pages, side by side. */
function Preview({ file, landscape, making }: { file: File | null; landscape: boolean; making: boolean }) {
  const strip = useRef<HTMLDivElement>(null);
  const [pages, setPages] = useState<number | null>(null);
  useEffect(() => {
    if (!file) return;
    let live = true;
    const draw = async () => {
      const pdfjs = await import("pdfjs-dist");
      pdfjs.GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/build/pdf.worker.min.mjs", import.meta.url).toString();
      const task = pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) });
      try {
        const pdf = await task.promise;
        const drawn: HTMLCanvasElement[] = [];
        for (let n = 1; live && n <= Math.min(SHOWN, pdf.numPages); n++) {
          const page = await pdf.getPage(n);
          const c = document.createElement("canvas");
          const viewport = page.getViewport({ scale: 1.4 });
          [c.width, c.height] = [viewport.width, viewport.height];
          await page.render({ canvas: c, canvasContext: c.getContext("2d")!, viewport }).promise;
          drawn.push(c);
        }
        if (!live) return;
        strip.current?.replaceChildren(...drawn);
        strip.current?.scrollTo({ left: 0 });
        setPages(pdf.numPages);
      } finally {
        void task.destroy();
      }
    };
    draw().catch(() => live && setPages(null));
    return () => {
      live = false;
    };
  }, [file]);
  const count = pages === null ? "" : pages === 1 ? "1 page" : `${pages} pages${pages > SHOWN ? `, the first ${SHOWN} shown` : ""}`;
  return (
    <>
      <div
        className={`m-pages ${landscape ? "wide" : ""} ${making ? "making" : ""}`}
        ref={strip}
        role="img"
        aria-label="How the PDF looks"
      />
      <p className="m-hint" role="status">
        {making ? "Making the PDF…" : count}
      </p>
    </>
  );
}

export function ShareSheet({ path, title, content, onClose }: { path: string; title: string; content: string; onClose: () => void }) {
  const [c, setC] = useState(last);
  const [pdf, setPdf] = useState<{ of: string; file: File } | null>(null);
  const [failed, setFailed] = useState<{ of: string; why: string } | null>(null);
  const [round, setRound] = useState(0);
  const isPdf = c.as === "pdf";
  const of = JSON.stringify([c.style, c.accent, c.landscape, content, round]);
  const choose = (p: Partial<Choice>) => {
    const next = { ...c, ...p };
    setC(next);
    localStorage.setItem(KEY, JSON.stringify(next));
  };
  useEffect(() => {
    if (!isPdf) return;
    const stop = new AbortController();
    // A moment, so running through the looks doesn't make one of each.
    const t = setTimeout(() => {
      makePdf(path, title, c, stop.signal)
        .then((file) => setPdf({ of, file }))
        .catch((e) => stop.signal.aborted || setFailed({ of, why: said(e) }));
    }, 250);
    return () => {
      clearTimeout(t);
      stop.abort();
    };
    // `of` has every choice that changes the PDF.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isPdf, of, path, title]);

  const why = isPdf && failed?.of === of ? failed.why : null;
  const file = isPdf ? (pdf?.of === of ? pdf.file : null) : new File([content], fileName(title, "md"), { type: "text/markdown" });
  // Some browsers share markdown only as plain text.
  const shared =
    file && !isPdf && !navigator.canShare?.({ files: [file] }) ? new File([content], fileName(title, "txt"), { type: "text/plain" }) : file;
  const canShare = !!shared && !!navigator.canShare?.({ files: [shared] });
  const share = () => {
    if (!shared) return;
    navigator
      .share({ files: [shared], title })
      .then(onClose)
      // Closing the share sheet isn't a failure.
      .catch((e: Error) => e.name !== "AbortError" && toast(said(e), undefined, "bad"));
  };
  const keep = () => {
    if (!file) return;
    save(file);
    toast(`Saved ${file.name}`, undefined, "ok");
    onClose();
  };
  return (
    <Sheet label="Share" onClose={onClose}>
      <h2 className="m-sheettitle">Share this note</h2>
      <div className="m-seg m-shareas" role="group" aria-label="Share as">
        <button type="button" aria-pressed={isPdf} title="A PDF, as it would print" onClick={() => choose({ as: "pdf" })}>
          PDF
        </button>
        <button type="button" aria-pressed={!isPdf} title="The note’s own file" onClick={() => choose({ as: "markdown" })}>
          Markdown
        </button>
      </div>
      {isPdf ? (
        <>
          {why ? (
            <div className="m-problem" role="alert">
              <b>No PDF</b>
              <p>{why}</p>
              <button type="button" className="m-link" title="Try to make the PDF again" onClick={() => setRound(round + 1)}>
                Try again
              </button>
            </div>
          ) : (
            <Preview file={pdf?.file ?? null} landscape={c.landscape} making={!file} />
          )}
          <div className="m-seg m-shareas" role="group" aria-label="Page">
            <button type="button" aria-pressed={!c.landscape} title="Print upright pages" onClick={() => choose({ landscape: false })}>
              Portrait
            </button>
            <button type="button" aria-pressed={c.landscape} title="Print pages on their side" onClick={() => choose({ landscape: true })}>
              Landscape
            </button>
          </div>
          <div className="m-field">
            <b>Look</b>
            <LookPicker
              style={c.style}
              accent={c.accent}
              onStyle={(style) => choose({ style })}
              onAccent={(accent) => choose({ accent })}
            />
          </div>
        </>
      ) : (
        <p className="m-quiet">The note’s file as it is, for another markdown app. Pictures in it aren’t included.</p>
      )}
      <div className="m-sharebar">
        {(canShare || !file) && (
          <button type="button" className="m-primary m-iconed" disabled={!canShare} title="Choose where to send it" onClick={share}>
            <Icon name="share" size={18} />
            Share
          </button>
        )}
        <button
          type="button"
          className={canShare || !file ? "m-link m-center" : "m-primary"}
          disabled={!file}
          title="Save the file on this device"
          onClick={keep}
        >
          Save to this device
        </button>
      </div>
    </Sheet>
  );
}
