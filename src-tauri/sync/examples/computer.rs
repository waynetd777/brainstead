// Copyright © 2026 Wayne Davies. Free software under the GNU General Public License, version 3 or later.
// See LICENSE for the full text.
// SPDX-License-Identifier: GPL-3.0-or-later

//! A computer to pair a phone with while testing: serves the vault at the first argument (a copy of the
//! fixture vault), keeping its devices in the second, and prints pairing codes.
//!
//!     cargo run -p brainstead-sync --all-features --example computer -- <vault> <data>

use std::path::PathBuf;

use brainstead_sync::actions::{Action, Ledger, Received};
use brainstead_sync::host::{local_ip, Desktop, Host};

struct Test(PathBuf);

impl Desktop for Test {
    fn root(&self) -> Result<PathBuf, String> {
        Ok(self.0.clone())
    }
    fn sources(&self) -> bool {
        false
    }
    fn apply(&self, _device: &str, a: &Action) -> Result<Received, String> {
        let r = Ledger::default().receive(&self.0, a, 0)?;
        println!("{} {}", a.label, r.problem.as_deref().unwrap_or("done"));
        Ok(r)
    }
    fn changed(&self) {
        println!("changed");
    }
    fn name(&self) -> String {
        "Maya’s MacBook".into()
    }
}

fn main() {
    let mut args = std::env::args_os().skip(1).map(PathBuf::from);
    let (Some(vault), Some(data)) = (args.next(), args.next()) else {
        eprintln!("Give a vault (a copy) and a folder for the devices.");
        std::process::exit(2);
    };
    let host = Host::new(Test(vault), data);
    host.start();
    // A new code whenever the last has run out or been used.
    loop {
        if host.code().is_none() {
            match host.new_code() {
                Ok((code, _)) => println!("code {code} at {}:{}", local_ip(), host.port()),
                Err(e) => println!("{e}"),
            }
        }
        std::thread::sleep(std::time::Duration::from_secs(1));
    }
}
