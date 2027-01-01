// Copyright © 2026 Wayne Davies. Free software under the GNU General Public License, version 3 or later.
// See LICENSE for the full text.
// SPDX-License-Identifier: GPL-3.0-or-later

//! The phone's side: pairing with the code the desktop shows, and each request after that.

use std::collections::BTreeMap;
use std::fs;
use std::io::{Read, Write};
use std::path::Path;
use std::sync::Mutex;
use std::time::Duration;

use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use crate::actions::{Action, Received};
use crate::files::{self, hash_file, inside, Capture, Goes, Hashes, List, Piece, Want};
use crate::phone::Phone;
use crate::{crypto, now_ms, DEVICE_HEADER, VERSION};

/// The most read of one reply: a piece of a file in base64, sealed in base64 again, with room over.
const REPLY: u64 = 64 << 20;
/// How many files are asked for at once.
const ASKED: usize = 400;
/// How many actions are sent at once.
const BATCH: usize = 200;
/// How often a sync starts over when things change under it.
const ROUNDS: usize = 5;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum LinkError {
    /// The computer isn't there: another network, asleep, or closed.
    Away(String),
    /// It doesn't know this device any more.
    NotPaired,
    Failed(String),
}

impl std::fmt::Display for LinkError {
    fn fmt(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result {
        match self {
            LinkError::Away(_) => f.write_str("The computer isn't on this network, or Brainstead isn't open on it."),
            LinkError::NotPaired => f.write_str("The computer doesn't know this device any more. Pair them again."),
            LinkError::Failed(m) => f.write_str(m),
        }
    }
}

type Res<T> = Result<T, LinkError>;

fn failed(e: impl ToString) -> LinkError {
    LinkError::Failed(e.to_string())
}

/// The pairing, as the phone keeps it. The key belongs in the phone's keychain.
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Pairing {
    pub id: String,
    pub key: String,
    /// The computer's name.
    pub name: String,
}

fn send(req: ureq::Request, body: Option<&str>) -> Res<String> {
    let r = match body {
        Some(b) => req.set("Content-Type", "application/json").send_string(b),
        None => req.call(),
    };
    let (r, ok) = match r {
        Ok(r) => (r, true),
        Err(ureq::Error::Status(401, _)) => return Err(LinkError::NotPaired),
        Err(ureq::Error::Status(_, r)) => (r, false),
        Err(e) => return Err(LinkError::Away(e.to_string())),
    };
    let mut text = String::new();
    r.into_reader().take(REPLY).read_to_string(&mut text).map_err(|e| LinkError::Away(e.to_string()))?;
    if ok {
        return Ok(text);
    }
    let said = serde_json::from_str::<Value>(&text).ok().and_then(|v| v["error"].as_str().map(str::to_string));
    Err(LinkError::Failed(said.unwrap_or_else(|| "The computer couldn't sync.".into())))
}

fn agent(seconds: u64) -> ureq::Agent {
    ureq::AgentBuilder::new()
        .timeout_connect(Duration::from_secs(4))
        .timeout_read(Duration::from_secs(seconds))
        .timeout_write(Duration::from_secs(seconds))
        .redirects(0)
        .build()
}

/// The computer at `url`, if it's Brainstead: its name.
pub fn hello(url: &str) -> Res<String> {
    let v: Value = serde_json::from_str(&send(agent(4).get(&format!("{url}/hello")), None)?).map_err(failed)?;
    if v["app"] != "brainstead" {
        return Err(failed("That isn't Brainstead."));
    }
    if v["v"] != VERSION {
        return Err(failed("Brainstead on this device and on the computer are different versions. Update both."));
    }
    Ok(v["name"].as_str().unwrap_or_default().to_string())
}

/// Pairs with the computer at `url` with the code it shows, checking it has the same key.
pub fn pair(url: &str, code: &str, name: &str) -> Res<Pairing> {
    let a = agent(15);
    let post = |path: &str, v: Value| -> Res<Value> {
        serde_json::from_str(&send(a.post(&format!("{url}{path}")), Some(&v.to_string()))?).map_err(failed)
    };
    let (state, msg) = crypto::phone_start(code);
    let r = post("/pair/start", json!({ "msg": msg }))?;
    let (Some(session), Some(theirs)) = (r["session"].as_str(), r["msg"].as_str()) else {
        return Err(failed("That isn't Brainstead, or it's an older version. Update it on the computer."));
    };
    let shared = crypto::phone_finish(state, &msg, theirs)
        .map_err(|_| failed("That code isn't the one shown on the computer, or it has expired."))?;
    let r = post("/pair/finish", json!({ "session": session, "proof": shared.phone_proof(), "name": name }))?;
    // Otherwise something else answered.
    if !r["proof"].as_str().is_some_and(|p| shared.check_computer(p)) {
        return Err(failed("The computer couldn't be checked, so it wasn't paired. Try again."));
    }
    let id = r["id"].as_str().ok_or_else(|| failed("The computer couldn't pair."))?;
    Ok(Pairing { id: id.into(), key: crypto::hex(&shared.key), name: r["name"].as_str().unwrap_or_default().into() })
}

/// What the desktop has.
#[derive(Debug, Clone, Deserialize)]
pub struct Theirs {
    /// Which vault it is: another one opened there isn't this phone's.
    pub vault: String,
    pub files: List,
    /// There, but not readable now: the phone keeps what it has of them.
    pub unread: Vec<String>,
    /// The sources that stayed on the computer (`files::name_mark`), and what waits in its Inbox. None
    /// from an older one.
    #[serde(default)]
    pub elsewhere: Vec<String>,
    #[serde(default)]
    pub captures: Vec<Capture>,
    /// Stands for the files as they were (`files::mark`); an older computer sends none.
    #[serde(default)]
    pub mark: Option<String>,
}

/// The paired computer, at the address it was found at.
pub struct Link {
    url: String,
    id: String,
    key: Vec<u8>,
    ctr: u64,
    /// The mark of the last list.
    pub listed: Option<String>,
}

impl Link {
    pub fn new(url: &str, p: &Pairing) -> Res<Link> {
        let key = crypto::unhex(&p.key).filter(|k| k.len() == 32).ok_or(LinkError::NotPaired)?;
        Ok(Link { url: url.trim_end_matches('/').into(), id: p.id.clone(), key, ctr: 0, listed: None })
    }

    fn call<T: DeserializeOwned>(&mut self, path: &str, body: &Value, seconds: u64) -> Res<T> {
        // Higher on every call, and after a restart too, by the clock.
        self.ctr = (self.ctr + 1).max(u64::try_from(now_ms()).unwrap_or(0));
        let inner = json!({ "ctr": self.ctr, "body": body }).to_string();
        let sealed = crypto::seal(&self.key, &crypto::request_aad(&self.id, path), inner.as_bytes()).map_err(failed)?;
        let req = agent(seconds).post(&format!("{}{path}", self.url)).set(DEVICE_HEADER, &self.id);
        let text = send(req, Some(&sealed))?;
        let plain = crypto::open(&self.key, &crypto::reply_aad(&self.id, path, self.ctr), &text)
            .map_err(|_| failed("The answer didn't come from the computer this device is paired with."))?;
        let mut v: Value = serde_json::from_slice(&plain).map_err(failed)?;
        if let Some(e) = v["error"].as_str() {
            return Err(failed(e));
        }
        serde_json::from_value(v["ok"].take()).map_err(failed)
    }

    /// Checks it's the computer paired with. `done`: the phone has just finished taking the files, for
    /// the computer to say when.
    pub fn hello(&mut self, done: bool) -> Res<()> {
        self.call::<Value>("/hello", &json!({ "done": done }), 6).map(|_| ())
    }

    /// The mark of the computer's files now, cheap to ask for: the same as `listed` when there's nothing
    /// new. None from an older computer.
    pub fn mark(&mut self) -> Res<Option<String>> {
        self.call::<Value>("/hello", &json!({ "mark": true }), 6).map(|v| v["mark"].as_str().map(str::to_string))
    }

    /// Sends actions, in order; an answer for each done, from the first. Fewer than were sent when
    /// one couldn't be done now.
    pub fn act(&mut self, list: &[Action]) -> Res<Vec<Received>> {
        self.call("/act", &json!(list), 60)
    }

    pub fn list(&mut self) -> Res<Theirs> {
        let theirs: Theirs = self.call("/list", &Value::Null, 120)?;
        self.listed.clone_from(&theirs.mark);
        Ok(theirs)
    }

    /// Brings `want` into `staging`, each whole and checked. What's there already from a sync that was
    /// cut off is carried on from. `progress` gets the bytes so far. Answers the files that changed on
    /// the computer while they were being fetched, which aren't there: list again for them.
    pub fn fetch(&mut self, want: &List, staging: &Path, progress: &mut dyn FnMut(u64)) -> Res<Vec<String>> {
        // A part is named by what the whole says, so a file changed since starts again.
        let part = |v: &str| staging.join(format!("{v}.part"));
        let whole = |v: &str| staging.join(v);
        fs::create_dir_all(staging).map_err(failed)?;
        let have = |v: &str| fs::metadata(part(v)).map_or(0, |m| m.len());
        let (mut left, mut missed, mut so_far) = (BTreeMap::new(), Vec::new(), 0);
        for (path, l) in want {
            if !l.v.bytes().all(|b| b.is_ascii_hexdigit()) || inside(staging, path).is_none() {
                return Err(failed("The computer sent a file name that can't be used."));
            }
            if whole(&l.v).is_file() {
                so_far += l.n;
            } else {
                so_far += have(&l.v);
                left.insert(path.clone(), l.clone());
            }
        }
        progress(so_far);
        while !left.is_empty() {
            let ask: Vec<Want> = left.iter().take(ASKED).map(|(p, l)| Want { path: p.clone(), from: have(&l.v) }).collect();
            let got: Vec<Piece> = self.call("/files", &json!(ask), 120)?;
            if got.is_empty() {
                return Err(failed("The computer sent nothing."));
            }
            for g in got {
                let Some(l) = left.get(&g.path).cloned() else { continue };
                if g.gone {
                    left.remove(&g.path);
                    missed.push(g.path);
                    continue;
                }
                // Two files that say the same share a part: the second finds it done.
                if whole(&l.v).is_file() {
                    left.remove(&g.path);
                    continue;
                }
                if g.from != have(&l.v) {
                    continue;
                }
                let data = crypto::unb64(&g.data).map_err(failed)?;
                let mut f = fs::OpenOptions::new().create(true).append(true).open(part(&l.v)).map_err(failed)?;
                f.write_all(&data).and_then(|()| f.sync_all()).map_err(failed)?;
                drop(f);
                so_far += data.len() as u64;
                progress(so_far);
                if g.end {
                    left.remove(&g.path);
                    if hash_file(&part(&l.v)).map_err(failed)? == l.v {
                        fs::rename(part(&l.v), whole(&l.v)).map_err(failed)?;
                    } else {
                        fs::remove_file(part(&l.v)).map_err(failed)?;
                        missed.push(g.path);
                    }
                }
            }
        }
        Ok(missed)
    }
}

/// How far a sync is, in bytes.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub struct Progress {
    pub done: u64,
    pub of: u64,
}

/// Where the phone is kept, held only for as long as each step needs it.
pub trait Holder {
    fn with<T>(&self, f: impl FnOnce(&mut Phone) -> T) -> T;
}

impl Holder for Mutex<Phone> {
    fn with<T>(&self, f: impl FnOnce(&mut Phone) -> T) -> T {
        f(&mut self.lock().unwrap_or_else(|e| e.into_inner()))
    }
}

/// A whole sync: what's queued goes, then the phone takes every change on the desktop. The phone
/// can be used all the while: what's done on it meanwhile goes too, before any file is replaced.
/// Cut off anywhere, the next one carries on. Answers how many files changed.
pub fn sync(phone: &impl Holder, hashes: &Hashes, link: &mut Link, staging: &Path, progress: &mut dyn FnMut(Progress)) -> Res<usize> {
    for _ in 0..ROUNDS {
        loop {
            let batch: Vec<Action> = phone.with(|p| p.queue().iter().take(BATCH).cloned().collect());
            if batch.is_empty() {
                break;
            }
            let answers = link.act(&batch)?;
            if answers.is_empty() {
                return Err(failed("The computer didn't take this device's changes."));
            }
            phone.with(|p| p.answered(&batch, answers)).map_err(failed)?;
        }
        let theirs = link.list()?;
        if !phone.with(|p| p.is_of(&theirs.vault)).map_err(failed)? {
            return Err(failed("Another vault is open on the computer. Open the one this device is a copy of, or pair again."));
        }
        let root = phone.with(|p| p.root().to_path_buf());
        let ours = files::list(&root, &Goes::all(), hashes).map_err(failed)?.files;
        // An empty vault is a fault, never a request to delete everything.
        if theirs.files.is_empty() && !ours.is_empty() {
            return Err(failed("The computer's vault is empty, so nothing was brought over."));
        }
        let new: List =
            theirs.files.iter().filter(|(p, l)| ours.get(*p).is_none_or(|o| o.v != l.v)).map(|(p, l)| (p.clone(), l.clone())).collect();
        let gone: Vec<String> = ours.keys().filter(|p| !theirs.files.contains_key(*p) && !theirs.unread.contains(p)).cloned().collect();
        let of = new.values().map(|l| l.n).sum();
        let missed = link.fetch(&new, staging, &mut |done| progress(Progress { done, of }))?;
        let got: List = new.into_iter().filter(|(p, _)| !missed.contains(p)).collect();
        let mut news = false;
        let whole = phone.with(|p| {
            // Something was done on the phone meanwhile: it goes first. What's fetched stays for then.
            if !p.queue().is_empty() {
                return Ok(false);
            }
            p.take(&got, staging, &gone)?;
            news = p.told(&theirs.captures, &theirs.elsewhere, theirs.unread.len())?;
            if missed.is_empty() {
                p.synced()?;
            }
            Ok(missed.is_empty())
        });
        if !whole.map_err(|e: String| failed(e))? {
            continue;
        }
        let _ = fs::remove_dir_all(staging);
        link.hello(true)?;
        // News with no file to it still has the pages read again.
        return Ok((got.len() + gone.len()).max(usize::from(news)));
    }
    Err(failed("The notes kept changing while they were being brought over. Try again in a moment."))
}
