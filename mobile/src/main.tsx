// Copyright © 2026 Wayne Davies. Free software under the GNU General Public License, version 3 or later.
// See LICENSE for the full text.
// SPDX-License-Identifier: GPL-3.0-or-later

import "@fontsource-variable/geist";
import "@fontsource-variable/geist-mono";
import "../../src/styles.css";
import "./mobile.css";
import { createRoot } from "react-dom/client";
import { vaultVersion } from "../../src/state";
import { applyTheme } from "../../src/store";
import { App } from "./App";
import { hear } from "./channel";
import { followLab } from "./lab";
import { thisKind, usePairing } from "./pairing";
import { Setup } from "./Setup";

// Which device the frame draws, for the room its notch and home bar take. A real one says so itself.
document.documentElement.dataset.device = new URLSearchParams(location.search).get("device") ?? "";

hear((m) => {
  if (m.type === "changed") vaultVersion.set({ n: vaultVersion.get().n + 1, changes: null });
  if (m.type === "theme") applyTheme(m.theme);
});
followLab();
/** The app, once this device has been paired. */
function Root() {
  return usePairing()[thisKind()] ? <App /> : <Setup />;
}

createRoot(document.getElementById("root")!).render(<Root />);
