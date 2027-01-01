// Copyright © 2026 Wayne Davies. Free software under the GNU General Public License, version 3 or later.
// See LICENSE for the full text.
// SPDX-License-Identifier: GPL-3.0-or-later

/** A link as it should be opened. Teams chats synced before 2.7.2 have `/_#/conversations/<id>`, which
 *  Teams no longer opens, so those become the form it does (`chat_link` in src-tauri/src/sync/reply.rs,
 *  which new captures get). The note keeps its link as it is; any other link is unchanged. */
export function linkToOpen(url: string): string {
  return url.replace(
    /^(https:\/\/teams\.(?:microsoft\.com|cloud\.microsoft))\/_#\/conversations\/([^/?&#]+)$/,
    "$1/_#/l/chat/$2/conversations",
  );
}
