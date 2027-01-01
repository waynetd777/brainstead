// Copyright © 2026 Wayne Davies. Free software under the GNU General Public License, version 3 or later.
// See LICENSE for the full text.
// SPDX-License-Identifier: GPL-3.0-or-later

//! A computer to pair a phone with while testing: serves the vault at the first argument (a copy of the
//! fixture vault), keeping its devices in the second, and prints pairing codes. What's directly in the
//! vault's sources/ waits in the Inbox until a phone deals with it.
//!
//!     cargo run -p brainstead-sync --all-features --example computer -- <vault> <data>

use std::path::PathBuf;
use std::sync::Mutex;

use brainstead_sync::actions::{Action, Ledger, Received};
use brainstead_sync::files::Capture;
use brainstead_sync::host::{local_ip, Desktop, Host};

struct Test(PathBuf, Mutex<Vec<String>>);

impl Desktop for Test {
    fn root(&self) -> Result<PathBuf, String> {
        Ok(self.0.clone())
    }
    fn sources(&self) -> bool {
        false
    }
    fn captures(&self) -> Vec<Capture> {
        let done = self.1.lock().unwrap();
        let files = std::fs::read_dir(self.0.join("sources")).into_iter().flatten().flatten();
        let mut all: Vec<_> = files
            .filter(|f| f.path().is_file())
            .map(|f| format!("sources/{}", f.file_name().to_string_lossy()))
            .filter(|p| !done.contains(p))
            .map(|path| Capture { path, what: "Email".into(), stamp: None })
            .collect();
        all.sort_by(|a, b| a.path.cmp(&b.path));
        all
    }
    fn apply(&self, _device: &str, a: &Action) -> Result<Received, String> {
        let r = Ledger::default().receive(&self.0, a, 0)?;
        if let Some((path, out)) = a.what.settles() {
            let mut done = self.1.lock().unwrap();
            done.retain(|p| p != path);
            if out {
                done.push(path.to_string());
            }
        }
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
    let host = Host::new(Test(vault, Mutex::default()), data);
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
