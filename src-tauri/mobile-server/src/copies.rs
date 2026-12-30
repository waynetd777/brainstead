// Copyright © 2026 Wayne Davies. Free software under the GNU General Public License, version 3 or later.
// See LICENSE for the full text.
// SPDX-License-Identifier: GPL-3.0-or-later

//! The two copies of the vault: made from the original, which is only ever read, and brought into
//! step with each other (`pull`). They live in one data folder outside the repo, which carries a
//! marker file so that `clean` can't be pointed at anything else.

use std::collections::BTreeMap;
use std::fs;
use std::path::{Component, Path, PathBuf};

use brainstead_core::vault::{mtime_ms, rel_of};
use walkdir::WalkDir;

const MARKER: &str = ".brainstead-mobile";

/// Where a vault-relative path is under `root`; None for one that would lead out of it or into a
/// dot folder.
pub fn inside(root: &Path, rel: &str) -> Option<PathBuf> {
    let p = Path::new(rel);
    let plain = p.components().all(|c| matches!(c, Component::Normal(n) if !n.to_string_lossy().starts_with('.')));
    (plain && !rel.is_empty() && !rel.contains('\\')).then(|| root.join(p))
}

fn real(p: &Path) -> Result<PathBuf, String> {
    p.canonicalize().map_err(|e| format!("Couldn't open {}: {e}", p.display()))
}

/// The data folder, made if need be, and refused when it holds the vault or is held by it.
pub fn prepare(data: &Path, source: &Path) -> Result<PathBuf, String> {
    if !source.is_dir() {
        return Err(format!("{} isn't a folder.", source.display()));
    }
    let source = real(source)?;
    // Checked before anything is made: a folder in the vault would be a write to it.
    let mut above = data.to_path_buf();
    while !above.exists() {
        if !above.pop() {
            return Err(format!("{} isn't a usable folder.", data.display()));
        }
    }
    if real(&above)?.starts_with(&source) {
        return Err("The copies can't be kept inside the vault.".into());
    }
    if data.exists() && !data.join(MARKER).exists() && fs::read_dir(data).map_err(|e| e.to_string())?.next().is_some() {
        return Err(format!("{} has other files in it, so it isn't used for the copies.", data.display()));
    }
    fs::create_dir_all(data).map_err(|e| format!("Couldn't make {}: {e}", data.display()))?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(data, fs::Permissions::from_mode(0o700)).map_err(|e| e.to_string())?;
    }
    fs::write(data.join(MARKER), "Copies made by Brainstead's mobile prototype. `make mobile-clean` deletes them.\n")
        .map_err(|e| e.to_string())?;
    let data = real(data)?;
    if source.starts_with(&data) {
        return Err("The vault can't be inside the folder the copies are kept in.".into());
    }
    Ok(data)
}

/// Deletes the data folder, if it's one of ours. False when there wasn't one.
pub fn clean(data: &Path) -> Result<bool, String> {
    if !data.exists() {
        return Ok(false);
    }
    if !data.join(MARKER).is_file() {
        return Err(format!("{} wasn't made by the mobile prototype, so it's left alone.", data.display()));
    }
    fs::remove_dir_all(data).map_err(|e| format!("Couldn't delete {}: {e}", data.display()))?;
    Ok(true)
}

/// Every file under `root` by its relative path, without dot files and folders. Links aren't
/// followed: they could lead out of the vault.
fn files(root: &Path) -> Result<BTreeMap<String, fs::Metadata>, String> {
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

/// One file copied with its modification time, which the lists and Search show and sort by.
fn copy(from: &Path, to: &Path) -> std::io::Result<()> {
    if let Some(d) = to.parent() {
        fs::create_dir_all(d)?;
    }
    let bytes = fs::read(from)?;
    fs::write(to, bytes)?;
    let at = fs::metadata(from)?.modified()?;
    fs::File::options().write(true).open(to)?.set_modified(at)
}

/// Copies the vault. Returns the files that couldn't be read, which are left out.
pub fn copy_vault(source: &Path, to: &Path, sources: bool) -> Result<Vec<String>, String> {
    let mut skipped = Vec::new();
    fs::create_dir_all(to).map_err(|e| e.to_string())?;
    for rel in files(source)?.into_keys() {
        if !sources && rel.starts_with("sources/") {
            continue;
        }
        let from = source.join(&rel);
        if let Err(e) = fs::File::open(&from) {
            skipped.push(format!("{rel}: {e}"));
            continue;
        }
        copy(&from, &to.join(&rel)).map_err(|e| format!("Couldn't copy {rel}: {e}"))?;
    }
    Ok(skipped)
}

fn is_text(rel: &str) -> bool {
    brainstead_core::vault::is_note_ext(rel)
}

/// Makes `phone` hold what `desktop` does: every file, or only `only`. Returns what changed.
/// Notes are compared by what they say, as an edit to a task keeps the file's modification time.
pub fn pull(desktop: &Path, phone: &Path, only: Option<&[String]>) -> Result<Vec<String>, String> {
    let err = |rel: &str, e: std::io::Error| format!("Couldn't bring {rel} over: {e}");
    let mut changed = Vec::new();
    if let Some(only) = only {
        for rel in only {
            let (d, p) = (inside(desktop, rel).ok_or("Not a path in the vault.")?, phone.join(rel));
            match (d.is_file(), p.is_file()) {
                (true, _) => {
                    if fs::read(&d).map_err(|e| err(rel, e))? != fs::read(&p).unwrap_or_default() || !p.is_file() {
                        copy(&d, &p).map_err(|e| err(rel, e))?;
                        changed.push(rel.clone());
                    }
                }
                (false, true) => {
                    fs::remove_file(&p).map_err(|e| err(rel, e))?;
                    changed.push(rel.clone());
                }
                (false, false) => {}
            }
        }
        return Ok(changed);
    }
    let theirs = files(desktop)?;
    let ours = files(phone)?;
    // An empty side is a fault, never a request to delete everything.
    if theirs.is_empty() && !ours.is_empty() {
        return Err("The desktop's copy is empty, so nothing was brought over.".into());
    }
    for (rel, m) in &theirs {
        let (d, p) = (desktop.join(rel), phone.join(rel));
        let same = match ours.get(rel) {
            None => false,
            Some(o) if o.len() != m.len() => false,
            Some(_) if is_text(rel) => fs::read(&d).map_err(|e| err(rel, e))? == fs::read(&p).map_err(|e| err(rel, e))?,
            Some(o) => mtime_ms(o) == mtime_ms(m),
        };
        if !same {
            copy(&d, &p).map_err(|e| err(rel, e))?;
            changed.push(rel.clone());
        }
    }
    for rel in ours.keys().filter(|r| !theirs.contains_key(*r)) {
        fs::remove_file(phone.join(rel)).map_err(|e| err(rel, e))?;
        changed.push(rel.clone());
    }
    Ok(changed)
}
