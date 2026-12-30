// Copyright © 2026 Wayne Davies. Free software under the GNU General Public License, version 3 or later.
// See LICENSE for the full text.
// SPDX-License-Identifier: GPL-3.0-or-later

// A note laid out for its PDF: the desktop's document look and print styles (src/styles.css), and its
// footer and narrow margins (pdfFooter). ?path, ?style, ?accent (src/docLook.ts) and ?landscape.

import "@fontsource-variable/geist";
import "@fontsource-variable/geist-mono";
import "../../src/styles.css";
import "./print.css";
import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { api, Doc } from "../../src/api";
import { bodyStartsWithH1 } from "../../src/docLook";
import { Markdown } from "../../src/md/Markdown";
import { loadImagesForPrint, pdfFooter } from "../../src/notes/actions";

const ask = new URLSearchParams(location.search);
const path = ask.get("path") ?? "";
const style = ask.get("style") ?? "brainstead";

function Page() {
  const [doc, setDoc] = useState<Doc | null>(null);
  useEffect(() => {
    void api.docRead(path).then(setDoc);
  }, []);
  const title = doc?.meta.summary.title;
  useEffect(() => {
    if (!title) return;
    document.title = title;
    pdfFooter(title);
    let still = 0;
    // Drawn, its lists and diagrams too, once nothing has changed for a moment (native/files.ts waits).
    const settle = () => {
      clearTimeout(still);
      still = window.setTimeout(() => {
        void Promise.all([loadImagesForPrint(), document.fonts.ready]).then(() => (document.documentElement.dataset.ready = ""));
      }, 400);
    };
    const redrawn = new MutationObserver(() => {
      void loadImagesForPrint();
      settle();
    });
    redrawn.observe(document.body, { childList: true, subtree: true });
    void loadImagesForPrint();
    settle();
    return () => {
      redrawn.disconnect();
      clearTimeout(still);
    };
  }, [title]);
  if (!doc) return null;
  return (
    <article
      className={`doc docsurf ${style === "brainstead" ? "" : "styled"}`}
      data-doc-theme="light"
      data-doc-style={style}
      data-doc-accent={ask.get("accent") ?? "brainstead"}
    >
      {!bodyStartsWithH1(doc.content) && <h1 className="h1 doc-page-title">{title}</h1>}
      <Markdown content={doc.content} path={path} root={doc.root} />
    </article>
  );
}

document.documentElement.dataset.theme = "light";
if (ask.has("landscape")) document.documentElement.classList.add("landscape");
createRoot(document.getElementById("root")!).render(<Page />);
