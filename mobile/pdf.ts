// Copyright © 2026 Wayne Davies. Free software under the GNU General Public License, version 3 or later.
// See LICENSE for the full text.
// SPDX-License-Identifier: GPL-3.0-or-later

// A note's PDF, for the prototype: headless Chrome prints print.html, where the app will use the
// phone's own printing. A profile of its own, deleted after, so it never touches yours.

import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Plugin } from "vite";

const CHROMES = [
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
];

export function notePdf(): Plugin {
  return {
    name: "note-pdf",
    configureServer(server) {
      server.middlewares.use("/pdf", (req, res) => {
        const fail = (code: number, why: string) => {
          res.statusCode = code;
          res.end(why);
        };
        const { port } = server.config.server;
        // Only the prototype's own pages, as its server has it: the notes are real.
        if (req.headers["x-brainstead-mobile"] === undefined || req.headers.host !== `127.0.0.1:${port}`) return fail(403, "Not allowed.");
        const chrome = CHROMES.find((c) => existsSync(c));
        if (!chrome) return fail(500, "The prototype needs Google Chrome on this computer to make a PDF.");
        const query = new URL(req.url ?? "", "http://x").search;
        const make = async () => {
          const dir = await mkdtemp(join(tmpdir(), "brainstead-pdf-"));
          try {
            const out = join(dir, "note.pdf");
            await new Promise<void>((done, bad) => {
              const run = execFile(
                chrome,
                [
                  "--headless",
                  "--no-first-run",
                  "--disable-background-networking",
                  "--disable-extensions",
                  `--user-data-dir=${join(dir, "profile")}`,
                  // Time for the note to be read and drawn, its diagrams and lists too.
                  "--virtual-time-budget=15000",
                  "--no-pdf-header-footer",
                  `--print-to-pdf=${out}`,
                  `http://127.0.0.1:${port}/print.html${query}`,
                ],
                { timeout: 45_000 },
                (e) => (e && !existsSync(out) ? bad(e) : done()),
              );
              // Another look chosen meanwhile: this one isn't wanted.
              res.on("close", () => run.kill());
            });
            const pdf = await readFile(out);
            res.setHeader("Content-Type", "application/pdf");
            res.end(pdf);
          } finally {
            await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
          }
        };
        make().catch(() => res.writableEnded || fail(500, "The PDF couldn’t be made. Try again."));
      });
    },
  };
}
