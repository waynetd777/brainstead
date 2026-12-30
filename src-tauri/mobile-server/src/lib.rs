// Copyright © 2026 Wayne Davies. Free software under the GNU General Public License, version 3 or later.
// See LICENSE for the full text.
// SPDX-License-Identifier: GPL-3.0-or-later

//! The mobile browser prototype's back end (docs/development.md, The mobile prototype): two copies
//! of a vault, one standing in for the phone and one for the desktop, and the sync between them.
//! `Lab::call` answers the same command names as the desktop app's Tauri commands, so the pages use
//! `src/api.ts` as it is; `lab_*` are the panel's own. The original vault is only read, to copy it.

pub use brainstead_sync::actions;
pub mod copies;

use std::fs;
use std::path::{Path, PathBuf};

use brainstead_core::tasks::in_quote;
use brainstead_core::write;
use brainstead_sync::files::inside;
use brainstead_sync::phone::{io, take, write_error, Phone};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use actions::{Ledger, What};

#[derive(Debug, Clone)]
pub struct Options {
    /// The original vault: only ever read.
    pub source: PathBuf,
    /// Where the copies are kept.
    pub data: PathBuf,
    /// Copies `sources/` too.
    pub sources: bool,
    /// The invented fixture vault, for the panel to say so.
    pub fixture: bool,
}

/// Everything but the notes themselves, kept so a restart carries on where it was.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
struct State {
    source: PathBuf,
    sources: bool,
    made_at: i64,
    skipped: Vec<String>,
    offline: bool,
    ledger: Ledger,
}

pub struct Lab {
    opts: Options,
    state: State,
    phone: Phone,
}

fn now() -> i64 {
    chrono::Utc::now().timestamp_millis()
}

impl Lab {
    /// Opens the copies, making them when there are none, or when they're of another vault or
    /// were made with a different choice about `sources/`.
    pub fn open(mut opts: Options) -> Result<Lab, String> {
        opts.data = copies::prepare(&opts.data, &opts.source)?;
        opts.source = opts.source.canonicalize().map_err(|e| e.to_string())?;
        let file = opts.data.join("state.json");
        let kept: Option<State> = match fs::read(&file) {
            // Unreadable state is said, not written over: it holds what the phone hasn't sent.
            Ok(b) => Some(serde_json::from_slice(&b).map_err(|e| format!("{} can't be read: {e}", file.display()))?),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => None,
            Err(e) => return Err(format!("{} can't be read: {e}", file.display())),
        };
        let state = match kept {
            Some(s) if s.source == opts.source && s.sources == opts.sources => s,
            _ => Self::fresh(&opts)?,
        };
        // Copies made before the phone kept its own state have it in the lab's.
        let own = opts.data.join("phone.json");
        if !own.exists() && file.exists() {
            fs::copy(&file, &own).map_err(|e| e.to_string())?;
        }
        let phone = Self::phone(&opts)?;
        Ok(Lab { opts, state, phone })
    }

    fn phone(opts: &Options) -> Result<Phone, String> {
        let mut p = Phone::open(opts.data.join("phone"), opts.data.join("phone.json"), None)?;
        // Just made, the two are the same.
        if p.last_sync().is_none() {
            p.synced()?;
        }
        Ok(p)
    }

    fn desktop(&self) -> PathBuf {
        self.opts.data.join("desktop")
    }

    /// New copies, put in place of the old ones only once both are whole.
    fn fresh(opts: &Options) -> Result<State, String> {
        let err = |e: std::io::Error| format!("Couldn't make the copies: {e}");
        let making = opts.data.join("making");
        if making.exists() {
            fs::remove_dir_all(&making).map_err(err)?;
        }
        let skipped = copies::copy_vault(&opts.source, &making.join("desktop"), opts.sources)?;
        copies::copy_vault(&making.join("desktop"), &making.join("phone"), true)?;
        let state = State { source: opts.source.clone(), sources: opts.sources, made_at: now(), skipped, ..State::default() };
        for f in ["state.json", "phone.json"] {
            let file = opts.data.join(f);
            if file.exists() {
                fs::remove_file(&file).map_err(err)?;
            }
        }
        for side in ["desktop", "phone"] {
            let to = opts.data.join(side);
            if to.exists() {
                fs::remove_dir_all(&to).map_err(err)?;
            }
            fs::rename(making.join(side), &to).map_err(err)?;
        }
        fs::remove_dir_all(&making).map_err(err)?;
        Self::save(opts, &state)?;
        Ok(state)
    }

    fn save(opts: &Options, state: &State) -> Result<(), String> {
        let text = serde_json::to_vec_pretty(state).map_err(|e| e.to_string())?;
        write::write_atomic(&opts.data.join("state.json"), &text, false).map_err(|e| e.to_string())
    }

    fn keep(&self) -> Result<(), String> {
        Self::save(&self.opts, &self.state)
    }

    /// Sends what's queued, in order: each leaves the queue once the desktop has answered it. Then
    /// the phone takes those files back; the desktop's other changes arrive with a full sync.
    fn send(&mut self) -> Result<(), String> {
        let desktop = self.desktop();
        let mut paths = Vec::new();
        while let Some(a) = self.phone.queue().first().cloned() {
            let r = self.state.ledger.receive(&desktop, &a, now())?;
            self.keep()?;
            paths.extend(a.paths());
            self.phone.answered(&[a], vec![r])?;
        }
        let changed = copies::pull(&desktop, self.phone.root(), Some(&paths))?;
        self.phone.refresh(&changed)
    }

    /// A whole sync: what's queued goes, then the phone takes every change on the desktop.
    fn sync(&mut self) -> Result<(), Value> {
        if self.state.offline {
            return Err(json!({ "code": "offline", "message": "The phone is offline. Its changes go across at the next sync." }));
        }
        self.send().map_err(io)?;
        let changed = copies::pull(&self.desktop(), self.phone.root(), None).map_err(io)?;
        self.phone.refresh(&changed).map_err(io)?;
        self.phone.synced().map_err(io)
    }

    /// Someone edits the task or the note on the desktop meanwhile. A task the phone has already
    /// changed but not sent is found as the desktop still has it.
    fn desktop_change(&mut self, path: &str, task: Option<(usize, String)>) -> Result<Value, Value> {
        let abs = inside(&self.desktop(), path).ok_or_else(|| io("Not a path in the vault."))?;
        let Some((line, mut text)) = task else {
            let old = fs::read_to_string(&abs).map_err(io)?;
            let gap = if old.ends_with('\n') { "\n" } else { "\n\n" };
            let stamp = chrono::Local::now().format("%H:%M");
            write::write_atomic(&abs, format!("{old}{gap}Added on the desktop at {stamp}.\n").as_bytes(), false).map_err(write_error)?;
            return Ok(Value::Null);
        };
        for a in self.phone.queue().iter().rev() {
            if let What::Task { path: p, expected, lines, .. } = &a.what {
                if p == path && lines.contains(&text) {
                    text.clone_from(expected);
                }
            }
        }
        let new = in_quote(&text, |l| match l.split_once("] ") {
            Some((mark, rest)) => format!("{mark}] (Edited on the desktop) {rest}"),
            None => l.to_string(),
        });
        write::edit_task(&abs, line, &text, |_| new).map_err(write_error)?;
        Ok(Value::Null)
    }

    /// A vault file on the phone, for the images in notes.
    pub fn file(&self, rel: &str) -> Option<PathBuf> {
        self.phone.file(rel)
    }

    fn status(&self) -> Value {
        let mut received: Vec<_> = self.state.ledger.0.values().collect();
        received.sort_by_key(|r| std::cmp::Reverse(r.at));
        received.truncate(6);
        json!({
            "fixture": self.opts.fixture,
            "sources": self.state.sources,
            "madeAt": self.state.made_at,
            "skipped": self.state.skipped,
            "offline": self.state.offline,
            "lastSync": self.phone.last_sync(),
            "queue": self.phone.queue().iter().map(|a| json!({ "id": a.id, "at": a.at, "label": a.label })).collect::<Vec<_>>(),
            "problems": self.phone.problems(),
            "received": received,
        })
    }

    /// Answers one command: the phone's own (`Phone::call`), or the panel's.
    pub fn call(&mut self, cmd: &str, args: Value) -> Result<Value, Value> {
        match cmd {
            "lab_status" => Ok(self.status()),
            "lab_sync" => self.sync().map(|()| self.status()),
            "lab_offline" => {
                #[derive(Deserialize)]
                struct A {
                    on: bool,
                }
                self.state.offline = take::<A>(args)?.on;
                self.keep().map_err(io)?;
                // Back in reach, it syncs by itself, as the app would.
                if !self.state.offline {
                    self.sync()?;
                }
                Ok(self.status())
            }
            "lab_desktop_change" => {
                #[derive(Deserialize)]
                #[serde(rename_all = "camelCase")]
                struct A {
                    path: String,
                    line: Option<usize>,
                    line_text: Option<String>,
                }
                let a: A = take(args)?;
                self.desktop_change(&a.path, a.line.zip(a.line_text))
            }
            "lab_dismiss" => {
                #[derive(Deserialize)]
                struct A {
                    id: String,
                }
                let id = take::<A>(args)?.id;
                self.phone.dismiss(&id).map_err(io)?;
                Ok(self.status())
            }
            "lab_restart" => {
                let offline = self.state.offline;
                self.state = Self::fresh(&self.opts).map_err(io)?;
                self.state.offline = offline;
                self.keep().map_err(io)?;
                self.phone = Self::phone(&self.opts).map_err(io)?;
                Ok(self.status())
            }
            _ => {
                let out = self.phone.call(cmd, args)?;
                if !self.state.offline {
                    self.send().map_err(io)?;
                }
                Ok(out)
            }
        }
    }
}

/// Where the copies go: the system's cache folder, one folder for the fixture vault and another
/// for a vault of your own, so trying one never disturbs the other.
pub fn data_dir(fixture: bool) -> Result<PathBuf, String> {
    let base = match std::env::var_os("BRAINSTEAD_MOBILE_DATA") {
        Some(d) => PathBuf::from(d),
        None => dirs::cache_dir().ok_or("No cache folder to keep the copies in.")?.join("brainstead-mobile"),
    };
    Ok(base.join(if fixture { "fixture" } else { "own" }))
}

/// Both sides' folders, for the tests.
pub fn sides(data: &Path) -> (PathBuf, PathBuf) {
    (data.join("phone"), data.join("desktop"))
}
