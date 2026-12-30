// Copyright © 2026 Wayne Davies. Free software under the GNU General Public License, version 3 or later.
// See LICENSE for the full text.
// SPDX-License-Identifier: GPL-3.0-or-later

// Called from Rust only (the app's own commands), so the pages are given none.
fn main() {
    tauri_plugin::Builder::new(&[])
        .ios_path("ios")
        .android_path("android")
        .build();
}
