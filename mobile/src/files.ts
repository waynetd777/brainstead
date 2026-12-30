// Copyright © 2026 Wayne Davies. Free software under the GNU General Public License, version 3 or later.
// See LICENSE for the full text.
// SPDX-License-Identifier: GPL-3.0-or-later

// A note as a file, and handing it over. This is the prototype's; the app's is native/files.ts, with the
// same exports.

export interface PdfLook {
  style: string;
  accent: string;
  landscape: boolean;
}

export const lookQuery = (path: string, c: PdfLook) =>
  new URLSearchParams({ path, style: c.style, accent: c.accent, ...(c.landscape ? { landscape: "1" } : {}) });

/** Headless Chrome prints it (mobile/pdf.ts). */
export async function notePdf(path: string, _title: string, c: PdfLook, signal: AbortSignal): Promise<Blob> {
  const r = await fetch(`/pdf?${lookQuery(path, c)}`, { headers: { "X-Brainstead-Mobile": "1" }, signal });
  if (!r.ok) throw new Error(await r.text());
  return r.blob();
}

export const canShare = (file: File) => !!navigator.canShare?.({ files: [file] });

/** Called straight from the tap, with the file already made: WebKit refuses a share that comes later.
 *  False when the share sheet was closed. */
export async function shareFile(file: File, title: string): Promise<boolean> {
  try {
    await navigator.share({ files: [file], title });
    return true;
  } catch (e) {
    if ((e as Error).name === "AbortError") return false;
    throw e;
  }
}

export const canSave = () => true;
export function saveFile(file: File): Promise<void> {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(file);
  a.download = file.name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
  return Promise.resolve();
}
