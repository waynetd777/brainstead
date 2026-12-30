// Copyright © 2026 Wayne Davies. Free software under the GNU General Public License, version 3 or later.
// See LICENSE for the full text.
// SPDX-License-Identifier: GPL-3.0-or-later

import { Store } from "../../../src/store";
import type { LabStatus } from "../labStatus";

/** What the app answers about its sync (`sync_status`). */
export interface AppStatus extends Pick<LabStatus, "offline" | "lastSync" | "queue" | "problems"> {
  paired: "paired" | "removed" | null;
  computer: string | null;
}

/** undefined until the app has said. */
export const linked = new Store<{ state: "paired" | "removed" | null | undefined; computer: string }>({
  state: undefined,
  computer: "your computer",
});
