// Copyright © 2026 Wayne Davies. Free software under the GNU General Public License, version 3 or later.
// See LICENSE for the full text.
// SPDX-License-Identifier: GPL-3.0-or-later

/** Commands that change nothing on the phone; the pages read again after any other. */
export const READS =
  /^(files_list|files_recent|bookmarks|doc_read|links_resolve|asset_find|search|tasks_all|tasks_query|task_around|projects_list|inbox_list|dataview_\w+|lab_status|lab_desktop_change)$/;
