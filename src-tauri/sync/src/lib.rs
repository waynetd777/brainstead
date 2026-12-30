// Copyright © 2026 Wayne Davies. Free software under the GNU General Public License, version 3 or later.
// See LICENSE for the full text.
// SPDX-License-Identifier: GPL-3.0-or-later

//! Mobile sync, for both sides (docs/development.md, Mobile sync). The phone sends what was done on
//! it as actions (actions.rs), each done once by the desktop on its own files; then it takes the files
//! that differ from its own (files.rs), into its copy (phone.rs). The desktop's files always win. Everything but pairing's
//! first two messages is encrypted with the key pairing agreed (crypto.rs).

pub mod actions;
#[cfg(feature = "client")]
pub mod client;
pub mod crypto;
pub mod files;
#[cfg(feature = "host")]
pub mod host;
pub mod phone;

/// Goes up when the two sides would misunderstand each other.
pub const VERSION: u32 = 1;
pub const SERVICE: &str = "_brainstead._tcp.local.";
pub const DEVICE_HEADER: &str = "X-Brainstead-Device";

pub fn now_ms() -> i64 {
    chrono::Utc::now().timestamp_millis()
}
