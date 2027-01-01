// Copyright © 2026 Wayne Davies. Free software under the GNU General Public License, version 3 or later.
// See LICENSE for the full text.
// SPDX-License-Identifier: GPL-3.0-or-later

//! The vault's files as sync sees them: what there is, what each says (by its hash), and pieces of
//! them to send.

use std::collections::{BTreeMap, HashMap, HashSet};
use std::fs;
use std::io::{Read, Seek, SeekFrom};
use std::path::{Component, Path, PathBuf};
use std::sync::Mutex;

use brainstead_core::links::nfc;
use brainstead_core::vault::{is_note_ext, mtime_ms, rel_of};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use walkdir::WalkDir;

/// The most of the files' contents sent in one reply.
pub const PIECE: u64 = 4 << 20;

/// Where a vault-relative path is under `root`; None for one that would lead out of it or into a
/// dot folder.
pub fn inside(root: &Path, rel: &str) -> Option<PathBuf> {
    let p = Path::new(rel);
    let plain = p.components().all(|c| matches!(c, Component::Normal(n) if !n.to_string_lossy().starts_with('.')));
    (plain && !rel.is_empty() && !rel.contains('\\')).then(|| root.join(p))
}

/// Every file under `root` by its relative path, without dot files and folders. Links aren't
/// followed: they could lead out of the vault.
pub fn files(root: &Path) -> Result<BTreeMap<String, fs::Metadata>, String> {
    let mut out = BTreeMap::new();
    let it = WalkDir::new(root).into_iter().filter_entry(|e| {
        let n = e.file_name().to_string_lossy();
        e.depth() == 0 || !(n.starts_with('.') || n == "node_modules")
    });
    for e in it {
        let e = e.map_err(|e| format!("Couldn't list the files: {e}"))?;
        if e.file_type().is_file() {
            if let Some(rel) = rel_of(root, e.path()) {
                out.insert(rel, e.metadata().map_err(|e| e.to_string())?);
            }
        }
    }
    Ok(out)
}

/// A file as listed: its length, when it changed, and a hash of what's in it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Listed {
    pub n: u64,
    /// In milliseconds.
    pub t: i64,
    pub v: String,
}

pub type List = BTreeMap<String, Listed>;

/// The hashes of files that aren't notes, by path, time and length: they're big, and not edited in
/// place. A note is read each time, as an edit to a task keeps its file's time and may keep its length.
#[derive(Default)]
pub struct Hashes(Mutex<HashMap<PathBuf, (i64, u64, String)>>);

pub fn hash_file(path: &Path) -> std::io::Result<String> {
    let mut h = Sha256::new();
    std::io::copy(&mut fs::File::open(path)?, &mut h)?;
    Ok(crate::crypto::hex(&h.finalize()))
}

/// The longest waiting capture sent: a longer one is named in the phone's Inbox, and read on the computer.
const LONGEST: u64 = 5 << 20;

/// A capture waiting in the computer's Inbox: an email, a chat or another file in `sources/`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Capture {
    pub path: String,
    /// What it is, as its row says ("Teams chat").
    pub what: String,
    pub stamp: Option<String>,
}

/// Which files go to phones.
#[derive(Debug, Default)]
pub struct Goes {
    sources: bool,
    /// Folders left out of Brainstead on the computer, by name.
    excluded: Vec<String>,
    /// Captures that can be read on a phone, sent though `sources/` isn't.
    waiting: HashSet<String>,
}

impl Goes {
    pub fn new(root: &Path, sources: bool, excluded: Vec<String>, captures: &[Capture]) -> Goes {
        let short = |p: &str| inside(root, p).and_then(|p| fs::metadata(p).ok()).is_some_and(|m| m.len() <= LONGEST);
        let reads = |p: &str| is_note_ext(p) || p.to_ascii_lowercase().ends_with(".txt");
        let waiting = captures.iter().map(|c| &c.path).filter(|p| reads(p) && short(p)).cloned().collect();
        Goes { sources, excluded, waiting }
    }

    /// Every file: what a phone has of its own copy.
    pub fn all() -> Goes {
        Goes { sources: true, ..Default::default() }
    }

    fn goes(&self, rel: &str) -> bool {
        let folders = rel.rsplit_once('/').map_or("", |(f, _)| f);
        if folders.split('/').any(|f| self.excluded.iter().any(|x| x == f)) {
            return false;
        }
        self.sources || !rel.starts_with("sources/") || self.waiting.contains(rel)
    }
}

/// Stands for a source's name as links give it, so a phone knows a link to one that stayed on the
/// computer without being told the names of what's there.
pub fn name_mark(link: &str) -> String {
    let name = link.split(['#', '|']).next().unwrap_or(link);
    let name = nfc(name.rsplit('/').next().unwrap_or(name).trim()).to_lowercase();
    crate::crypto::hex(&Sha256::digest(name.strip_suffix(".md").unwrap_or(&name).as_bytes())[..5])
}

/// Stands for the names, times and lengths of what `list` would give, without reading a file: the same
/// again means there's nothing new. An edit that changes neither time nor length is missed, so it only
/// saves a list, and one is still made now and then.
pub fn mark(root: &Path, goes: &Goes, captures: &[Capture]) -> Result<String, String> {
    let mut h = Sha256::new();
    h.update(root.to_string_lossy().as_bytes());
    for (rel, m) in files(root)?.iter().filter(|(rel, _)| goes.goes(rel)) {
        h.update(format!("\n{rel}\0{}\0{}", mtime_ms(m), m.len()).as_bytes());
    }
    for c in captures {
        h.update(format!("\n\0{}", c.path).as_bytes());
    }
    Ok(crate::crypto::hex(&h.finalize()[..16]))
}

/// What there is under `root`.
#[derive(Debug, Default)]
pub struct Listing {
    pub files: List,
    /// There, but not readable now (still in the cloud, say): named, so that its absence isn't taken
    /// for its deletion.
    pub unread: Vec<String>,
    /// The sources that don't go, by `name_mark`.
    pub elsewhere: Vec<String>,
}

pub fn list(root: &Path, goes: &Goes, hashes: &Hashes) -> Result<Listing, String> {
    let (mut out, mut unread, mut elsewhere) = (List::new(), Vec::new(), Vec::new());
    for (rel, m) in files(root)? {
        if !goes.goes(&rel) {
            if rel.starts_with("sources/") {
                elsewhere.push(name_mark(&rel));
            }
            continue;
        }
        let abs = root.join(&rel);
        let at = (mtime_ms(&m), m.len());
        let known = (!is_note_ext(&rel))
            .then(|| hashes.0.lock().unwrap().get(&abs).filter(|(t, n, _)| (*t, *n) == at).map(|(_, _, v)| v.clone()))
            .flatten();
        let v = match known.map_or_else(|| hash_file(&abs), Ok) {
            Ok(v) => v,
            Err(_) => {
                unread.push(rel);
                continue;
            }
        };
        if !is_note_ext(&rel) {
            hashes.0.lock().unwrap().insert(abs, (at.0, at.1, v.clone()));
        }
        out.insert(rel, Listed { n: at.1, t: at.0, v });
    }
    Ok(Listing { files: out, unread, elsewhere })
}

/// Part of a file wanted: from this byte on.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Want {
    pub path: String,
    #[serde(default)]
    pub from: u64,
}

/// Part of a file sent. `gone` when it isn't there any more.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Piece {
    pub path: String,
    pub from: u64,
    /// Base64.
    pub data: String,
    /// It's the file's end.
    pub end: bool,
    #[serde(default)]
    pub gone: bool,
}

/// The files wanted, in order, as far as one reply goes: at least a piece of the first.
pub fn pieces(root: &Path, goes: &Goes, wants: &[Want]) -> Result<Vec<Piece>, String> {
    let real = root.canonicalize().map_err(|e| e.to_string())?;
    let (mut left, mut out) = (PIECE, Vec::new());
    for w in wants {
        if left == 0 {
            break;
        }
        let none = || Piece { path: w.path.clone(), from: w.from, data: String::new(), end: true, gone: true };
        // Where it really is: a link could lead out of the vault.
        let abs = inside(root, &w.path).filter(|_| goes.goes(&w.path)).and_then(|p| p.canonicalize().ok()).filter(|p| {
            p.is_file() && p.strip_prefix(&real).is_ok_and(|r| inside(&real, &r.to_string_lossy().replace('\\', "/")).is_some())
        });
        let Some(abs) = abs else {
            out.push(none());
            continue;
        };
        let read = || -> std::io::Result<(Vec<u8>, bool)> {
            let mut f = fs::File::open(&abs)?;
            let len = f.metadata()?.len();
            f.seek(SeekFrom::Start(w.from))?;
            let mut b = Vec::new();
            f.take(left).read_to_end(&mut b)?;
            let end = w.from + b.len() as u64 >= len;
            Ok((b, end))
        };
        let (b, end) = read().map_err(|e| format!("{} couldn't be read: {e}", w.path))?;
        left -= b.len() as u64;
        out.push(Piece { path: w.path.clone(), from: w.from, data: crate::crypto::b64(&b), end, gone: false });
    }
    Ok(out)
}
