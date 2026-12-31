// Copyright © 2026 Wayne Davies. Free software under the GNU General Public License, version 3 or later.
// See LICENSE for the full text.
// SPDX-License-Identifier: GPL-3.0-or-later

// The app's build of the prototype's pages: the same, but over the real Tauri, and with the real
// pairing and sync (src/native/) in place of the prototype's.

import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const here = (p: string) => fileURLToPath(new URL(p, import.meta.url));

export default defineConfig({
  root: here("."),
  base: "./",
  cacheDir: here("../node_modules/.vite-mobile-app"),
  plugins: [react()],
  clearScreen: false,
  resolve: {
    alias: [
      { find: /^@tauri-apps\/api\/core$/, replacement: here("./src/native/core.ts") },
      { find: /^\.\/lab$/, replacement: here("./src/native/lab.ts") },
      { find: /^\.\/frame$/, replacement: here("./src/native/frame.ts") },
      { find: /^\.\/files$/, replacement: here("./src/native/files.ts") },
      { find: /^\.\/lock$/, replacement: here("./src/native/lock.ts") },
      { find: /^\.\/shared$/, replacement: here("./src/native/shared.ts") },
      { find: /^\.\/link$/, replacement: here("./src/native/link.ts") },
      // What a phone has no use for: windows, file dialogs, folders.
      {
        find: /^@tauri-apps\/(?:api|plugin)[-/](window|webview|webviewWindow|dialog|path)$/,
        replacement: here("./src/tauri/$1.ts"),
      },
    ],
  },
  build: {
    target: "safari16",
    outDir: here("./dist"),
    emptyOutDir: true,
    rollupOptions: { input: [here("./app.html"), here("./print.html")] },
  },
});
