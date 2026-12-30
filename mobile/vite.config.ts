// Copyright © 2026 Wayne Davies. Free software under the GNU General Public License, version 3 or later.
// See LICENSE for the full text.
// SPDX-License-Identifier: GPL-3.0-or-later

import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";
import { notePdf } from "./pdf";

const here = (p: string) => fileURLToPath(new URL(p, import.meta.url));

// The mobile browser prototype (docs/development.md). The pages use the desktop's modules, whose
// Tauri calls go to src/tauri/ here: one place, which goes when there's a Tauri app round them.
/** The app's own icon on every page, for the browser's tab. */
const icon: Plugin = {
  name: "app-icon",
  transformIndexHtml: () => [
    { tag: "link", attrs: { rel: "icon", type: "image/png", href: "/128x128.png" }, injectTo: "head" },
    { tag: "link", attrs: { rel: "apple-touch-icon", href: "/icon.png" }, injectTo: "head" },
  ],
};

export default defineConfig({
  root: here("."),
  // Not the desktop's (node_modules/.vite), so the two dev servers can run side by side.
  cacheDir: here("../node_modules/.vite-mobile"),
  plugins: [react(), notePdf(), icon],
  // Only for the icon; a build has no use for the rest.
  publicDir: here("../src-tauri/icons"),
  clearScreen: false,
  resolve: { alias: [{ find: /^@tauri-apps\/(api|plugin)[-/](.+)$/, replacement: here("./src/tauri/$2.ts") }] },
  server: {
    // Only this computer: the copies hold real notes.
    host: "127.0.0.1",
    port: 1450,
    strictPort: true,
    proxy: { "/api": { target: "http://127.0.0.1:1451", changeOrigin: true } },
    fs: { allow: [here("..")] },
  },
  build: {
    copyPublicDir: false,
    rollupOptions: { input: [here("./index.html"), here("./app.html"), here("./desktop.html"), here("./print.html")] },
  },
});
