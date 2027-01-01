// Copyright © 2026 Wayne Davies. Free software under the GNU General Public License, version 3 or later.
// See LICENSE for the full text.
// SPDX-License-Identifier: GPL-3.0-or-later

/** Something on its way, or a long note still being drawn. */
export function Loading({ what }: { what: string }) {
  return (
    <p className="m-loading" role="status">
      <span className="spin" aria-hidden />
      {what}
    </p>
  );
}
