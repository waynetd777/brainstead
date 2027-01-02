// Copyright © 2026 Wayne Davies. Free software under the GNU General Public License, version 3 or later.
// See LICENSE for the full text.
// SPDX-License-Identifier: GPL-3.0-or-later

//! The two sides talking over a real connection on this computer.

use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

use brainstead_core::lists::BOOKMARKS;
use brainstead_core::write::WriteError;
use brainstead_sync::actions::{Action, Received, What};
use brainstead_sync::client::{hello, pair, sync, Link, LinkError, Pairing, Progress};
use brainstead_sync::files::{Capture, Hashes, List, PIECE};
use brainstead_sync::host::{Desktop, Host};
use brainstead_sync::phone::Phone;
use serde_json::{json, Value};
use tempfile::TempDir;

struct Mac {
    root: PathBuf,
    sources: Arc<AtomicBool>,
    full: Arc<AtomicBool>,
    /// The Inbox's captures, and the folders left out.
    captures: Arc<Mutex<Vec<Capture>>>,
    excluded: Arc<Mutex<Vec<String>>>,
}

impl Desktop for Mac {
    fn root(&self) -> Result<PathBuf, String> {
        Ok(self.root.clone())
    }
    fn sources(&self) -> bool {
        self.sources.load(Ordering::SeqCst)
    }
    fn excluded(&self) -> Vec<String> {
        self.excluded.lock().unwrap().clone()
    }
    fn captures(&self) -> Vec<Capture> {
        let all = self.captures.lock().unwrap().clone();
        all.into_iter().filter(|c| self.root.join(&c.path).is_file()).collect()
    }
    fn apply(&self, _: &str, a: &Action) -> Result<Received, String> {
        if self.full.load(Ordering::SeqCst) {
            return Err("The disk is full.".into());
        }
        let problem = match a.apply(&self.root, None) {
            Ok(_) => None,
            Err(WriteError::Io(m)) => return Err(m),
            Err(e) => Some(e.to_string()),
        };
        if let Some((path, out)) = a.what.settles() {
            let mut all = self.captures.lock().unwrap();
            all.retain(|c| c.path != path);
            if !out {
                all.push(capture(path));
            }
        }
        Ok(Received { at: 1, label: a.label.clone(), problem })
    }
    fn name(&self) -> String {
        "Test computer".into()
    }
}

struct Setup {
    dir: TempDir,
    host: Arc<Host>,
    sources: Arc<AtomicBool>,
    full: Arc<AtomicBool>,
    captures: Arc<Mutex<Vec<Capture>>>,
    excluded: Arc<Mutex<Vec<String>>>,
}

fn capture(path: &str) -> Capture {
    Capture { path: path.into(), what: "Email".into(), stamp: Some("2026-12-30 09:00".into()) }
}

impl Setup {
    fn new() -> Setup {
        let dir = TempDir::new().unwrap();
        let root = dir.path().join("vault");
        for (p, t) in [
            ("To Do.md", "## To Do\n\n- [ ] Call Sam\n- [ ] Buy compost\n"),
            ("People/Maya.md", "Hello"),
            ("sources/Report.md", "Long"),
            (".hidden/x.md", "no"),
        ] {
            let p = root.join(p);
            fs::create_dir_all(p.parent().unwrap()).unwrap();
            fs::write(p, t).unwrap();
        }
        fs::create_dir_all(dir.path().join("data")).unwrap();
        let (sources, full) = (Arc::new(AtomicBool::new(false)), Arc::new(AtomicBool::new(false)));
        let (captures, excluded) = (Arc::default(), Arc::default());
        let mac =
            Mac { root, sources: sources.clone(), full: full.clone(), captures: Arc::clone(&captures), excluded: Arc::clone(&excluded) };
        let host = Host::quiet(mac, dir.path().join("data"));
        Setup { host, dir, sources, full, captures, excluded }
    }
    fn root(&self) -> PathBuf {
        self.dir.path().join("vault")
    }
    fn staging(&self) -> PathBuf {
        self.dir.path().join("staging")
    }
    fn url(&self) -> String {
        format!("http://127.0.0.1:{}", self.host.port())
    }
    fn pair(&self) -> Pairing {
        let (code, _) = self.host.new_code().unwrap();
        pair(&self.url(), &code, "Test phone").unwrap()
    }
    fn link(&self) -> Link {
        // Pairing starts the server, so its address comes after.
        let p = self.pair();
        Link::new(&self.url(), &p).unwrap()
    }
}

fn tick(id: &str, words: &str) -> Action {
    let (was, now) = (format!("- [ ] {words}"), format!("- [x] {words}"));
    let what = What::Task { path: "To Do.md".into(), line: 2, expected: was, lines: vec![now] };
    Action { id: id.into(), at: 1, label: format!("Ticked {words}"), what }
}

fn text(p: &Path) -> String {
    fs::read_to_string(p).unwrap()
}

#[test]
fn pairs_with_the_code_and_forgets() {
    let s = Setup::new();
    assert_eq!(s.host.port(), 0, "nothing listens until there's a reason to");
    let mut link = s.link();
    assert_eq!(hello(&s.url()).unwrap(), "Test computer");
    link.hello(false).unwrap();
    let all = s.host.list().unwrap();
    assert_eq!(all.len(), 1);
    assert_eq!(all[0].name, "Test phone");
    assert!(s.host.code().is_none(), "a code works once");
    s.host.new_code().unwrap();
    s.host.forget(&all[0].id).unwrap();
    assert_eq!(link.hello(false).unwrap_err(), LinkError::NotPaired);
    s.host.cancel_code();
    assert_eq!(s.host.port(), 0);
    // The listener lets go within a tenth of a second.
    std::thread::sleep(std::time::Duration::from_millis(400));
    assert!(matches!(link.hello(false), Err(LinkError::Away(_))));
}

#[test]
fn five_wrong_codes_and_it_is_gone() {
    let s = Setup::new();
    let (code, _) = s.host.new_code().unwrap();
    let wrong = if code == "000000" { "000001" } else { "000000" };
    let url = s.url();
    // Side by side: each wrong try is held for a second.
    let all: Vec<_> = (0..4)
        .map(|_| {
            let (url, wrong) = (url.clone(), wrong.to_string());
            std::thread::spawn(move || pair(&url, &wrong, "x").is_err())
        })
        .collect();
    assert!(all.into_iter().all(|t| t.join().unwrap()));
    assert!(s.host.code().is_some());
    assert!(pair(&url, wrong, "x").is_err());
    assert!(s.host.code().is_none());
    assert!(pair(&url, &code, "x").is_err());
    assert!(s.host.list().unwrap().is_empty());
}

#[test]
fn a_recorded_request_cannot_be_sent_again() {
    let s = Setup::new();
    let p = s.pair();
    let (mut a, mut b) = (Link::new(&s.url(), &p).unwrap(), Link::new(&s.url(), &p).unwrap());
    // The key of another pairing isn't taken for this one.
    let mut other = Link::new(&s.url(), &Pairing { key: "00".repeat(32), ..p.clone() }).unwrap();
    assert_eq!(other.hello(false).unwrap_err(), LinkError::NotPaired);
    let sealed = {
        let key = brainstead_sync::crypto::unhex(&p.key).unwrap();
        let aad = brainstead_sync::crypto::request_aad(&p.id, "/hello");
        brainstead_sync::crypto::seal(&key, &aad, br#"{"ctr":5}"#).unwrap()
    };
    let raw = || {
        ureq::post(&format!("{}/hello", s.url()))
            .set(brainstead_sync::DEVICE_HEADER, &p.id)
            .send_string(&sealed)
            .map(|r| r.status())
            .map_err(Box::new)
    };
    assert_eq!(raw().unwrap(), 200);
    assert!(raw().is_err_and(|e| matches!(*e, ureq::Error::Status(409, _))));
    a.hello(false).unwrap();
    std::thread::sleep(std::time::Duration::from_millis(5));
    b.hello(false).unwrap();
}

#[test]
fn actions_are_done_once_and_problems_said() {
    let s = Setup::new();
    let mut link = s.link();
    let list = [tick("1", "Call Sam"), tick("2", "Gone since")];
    let r = link.act(&list).unwrap();
    assert!(r[0].problem.is_none() && r[1].problem.is_some());
    let after = text(&s.root().join("To Do.md"));
    assert!(after.contains("- [x] Call Sam"));
    // The answer was lost on the way, so they're sent again.
    assert_eq!(link.act(&list).unwrap(), r);
    assert_eq!(text(&s.root().join("To Do.md")), after);
    // One that can't be done now isn't answered for, and is done when it's sent again.
    s.full.store(true, Ordering::SeqCst);
    let more = [list[0].clone(), tick("3", "Buy compost")];
    assert_eq!(link.act(&more).unwrap().len(), 1);
    assert!(link.act(&more[1..]).is_err());
    s.full.store(false, Ordering::SeqCst);
    assert!(link.act(&more).unwrap()[1].problem.is_none());
}

#[test]
fn files_come_whole_and_only_the_ones_that_go() {
    let s = Setup::new();
    let big: Vec<u8> = (0..PIECE as usize * 2 + 12345).map(|i| (i * 31 % 251) as u8).collect();
    fs::create_dir_all(s.root().join("images")).unwrap();
    fs::write(s.root().join("images/Plan.png"), &big).unwrap();
    fs::write(s.root().join("images/Same.png"), &big).unwrap();
    fs::write(s.root().join("Empty.md"), "").unwrap();
    let mut link = s.link();
    let t = link.list().unwrap();
    let names: Vec<_> = t.files.keys().map(String::as_str).collect();
    assert_eq!(names, ["Empty.md", "People/Maya.md", "To Do.md", "images/Plan.png", "images/Same.png"]);
    let mut seen = 0;
    assert!(link.fetch(&t.files, &s.staging(), &mut |n| seen = n).unwrap().is_empty());
    assert!(seen >= big.len() as u64);
    assert_eq!(fs::read(s.staging().join(&t.files["images/Plan.png"].v)).unwrap(), big);
    assert_eq!(text(&s.staging().join(&t.files["People/Maya.md"].v)), "Hello");
    assert_eq!(fs::read(s.staging().join(&t.files["Empty.md"].v)).unwrap(), b"");
    // Not sources, a dot folder, or a way out, whatever is asked for.
    let one = |p: &str| List::from([(p.to_string(), t.files["To Do.md"].clone())]);
    let _ = fs::remove_dir_all(s.staging());
    assert_eq!(link.fetch(&one("sources/Report.md"), &s.staging(), &mut |_| {}).unwrap(), ["sources/Report.md"]);
    assert!(link.fetch(&one("../data/sync-devices.json"), &s.staging(), &mut |_| {}).is_err());
    s.sources.store(true, Ordering::SeqCst);
    assert!(link.list().unwrap().files.contains_key("sources/Report.md"));
    link.hello(true).unwrap();
    assert!(s.host.list().unwrap()[0].synced > 0);
}

#[test]
fn a_cut_off_file_is_carried_on_and_a_changed_one_said() {
    let s = Setup::new();
    let mut link = s.link();
    let t = link.list().unwrap();
    let l = &t.files["People/Maya.md"];
    fs::create_dir_all(s.staging()).unwrap();
    fs::write(s.staging().join(format!("{}.part", l.v)), "Hel").unwrap();
    let want = List::from([("People/Maya.md".to_string(), l.clone())]);
    let mut first = None;
    link.fetch(&want, &s.staging(), &mut |n| {
        first.get_or_insert(n);
    })
    .unwrap();
    assert_eq!(first, Some(3));
    assert_eq!(text(&s.staging().join(&l.v)), "Hello");
    // A task edit that keeps the note's time and length is still seen.
    let p = s.root().join("People/Maya.md");
    let at = fs::metadata(&p).unwrap().modified().unwrap();
    fs::write(&p, "Jello").unwrap();
    fs::File::options().write(true).open(&p).unwrap().set_modified(at).unwrap();
    assert_ne!(link.list().unwrap().files["People/Maya.md"].v, l.v);
    fs::remove_dir_all(s.staging()).unwrap();
    assert_eq!(link.fetch(&want, &s.staging(), &mut |_| {}).unwrap(), ["People/Maya.md"]);
    assert_eq!(fs::read_dir(s.staging()).unwrap().count(), 0);
}

#[cfg(unix)]
#[test]
fn keys_are_private_and_links_do_not_lead_out() {
    use std::os::unix::fs::PermissionsExt;
    let s = Setup::new();
    let mut link = s.link();
    let keys = s.dir.path().join("data/sync-devices.json");
    assert_eq!(fs::metadata(keys).unwrap().permissions().mode() & 0o077, 0);
    fs::write(s.dir.path().join("secret.md"), "secret").unwrap();
    std::os::unix::fs::symlink(s.dir.path().join("secret.md"), s.root().join("Way out.md")).unwrap();
    let t = link.list().unwrap();
    assert!(!t.files.contains_key("Way out.md"));
    let want = List::from([("Way out.md".to_string(), t.files["To Do.md"].clone())]);
    assert_eq!(link.fetch(&want, &s.staging(), &mut |_| {}).unwrap(), ["Way out.md"]);
}

struct Device {
    phone: Mutex<Phone>,
    hashes: Hashes,
    link: Link,
}

impl Device {
    fn new(s: &Setup) -> Device {
        let at = |n: &str| s.dir.path().join(n);
        let phone = Phone::open(at("phone"), at("phone.json"), Some(&at("index.db"))).unwrap();
        Device { phone: Mutex::new(phone), hashes: Hashes::default(), link: s.link() }
    }
    fn sync(&mut self, s: &Setup, on: &mut dyn FnMut(Progress)) -> Result<usize, LinkError> {
        sync(&self.phone, &self.hashes, &mut self.link, &s.staging(), on)
    }
    fn call(&self, cmd: &str, args: serde_json::Value) -> serde_json::Value {
        self.phone.lock().unwrap().call(cmd, args).unwrap()
    }
    fn toggle(&self, words: &str) {
        let root = self.phone.lock().unwrap().root().join("To Do.md");
        let t = text(&root);
        let was = format!("- [ ] {words}");
        let line = t.lines().position(|l| l == was).unwrap();
        let args = json!({ "path": "To Do.md", "line": line, "lineText": was, "done": true, "today": "2026-12-30" });
        self.phone.lock().unwrap().call("task_toggle", args).unwrap();
    }
    fn read(&self, rel: &str) -> String {
        text(&self.phone.lock().unwrap().root().join(rel))
    }
    fn waiting(&self) -> usize {
        self.phone.lock().unwrap().queue().len()
    }
}

#[test]
fn a_whole_sync_both_ways() {
    let s = Setup::new();
    let mut d = Device::new(&s);
    let mut last = Progress { done: 0, of: 0 };
    assert_eq!(d.sync(&s, &mut |p| last = p).unwrap(), 2);
    assert!(last.of > 0 && last.done == last.of);
    assert_eq!(d.sync(&s, &mut |_| {}).unwrap(), 0, "nothing changed, nothing is fetched");
    assert!(!s.staging().exists());
    let modified = |p: PathBuf| fs::metadata(p).unwrap().modified().unwrap().duration_since(std::time::UNIX_EPOCH).unwrap().as_millis();
    assert_eq!(modified(s.dir.path().join("phone/People/Maya.md")), modified(s.root().join("People/Maya.md")));
    // Done on the phone while it's away, and another line changed on the computer.
    d.toggle("Call Sam");
    let todo = s.root().join("To Do.md");
    fs::write(&todo, text(&todo).replace("Buy compost", "Buy much compost")).unwrap();
    fs::remove_file(s.root().join("People/Maya.md")).unwrap();
    fs::write(s.root().join("New.md"), "- [ ] From the computer").unwrap();
    assert_eq!(d.waiting(), 1);
    d.sync(&s, &mut |_| {}).unwrap();
    assert_eq!(d.waiting(), 0);
    let now = text(&todo);
    assert!(now.contains("- [x] Call Sam") && now.contains("Buy much compost"));
    assert_eq!(d.read("To Do.md"), now);
    let mut p = d.phone.lock().unwrap();
    assert!(p.file("People/Maya.md").is_none() && !p.root().join("People").exists());
    let tasks = p.call("tasks_all", json!({})).unwrap().to_string();
    assert!(tasks.contains("From the computer") && tasks.contains("much compost"));
    assert!(p.problems().is_empty() && p.last_sync().is_some());
}

#[test]
fn the_computers_change_wins_and_is_said() {
    let s = Setup::new();
    let mut d = Device::new(&s);
    d.sync(&s, &mut |_| {}).unwrap();
    d.toggle("Call Sam");
    let todo = s.root().join("To Do.md");
    fs::write(&todo, text(&todo).replace("Call Sam", "Call Sam on Friday")).unwrap();
    d.sync(&s, &mut |_| {}).unwrap();
    assert!(d.read("To Do.md").contains("- [ ] Call Sam on Friday"));
    assert_eq!(d.phone.lock().unwrap().problems().len(), 1);
}

#[test]
fn what_is_done_during_a_sync_is_not_lost() {
    let s = Setup::new();
    let mut d = Device::new(&s);
    d.sync(&s, &mut |_| {}).unwrap();
    fs::write(s.root().join("Later.md"), "x".repeat(50)).unwrap();
    // Ticked just as the files are coming.
    let Device { phone, hashes, link } = &mut d;
    let shared = &*phone;
    let mut once = true;
    sync(shared, hashes, link, &s.staging(), &mut |_| {
        if std::mem::take(&mut once) {
            let args = json!({ "path": "To Do.md", "line": 2, "lineText": "- [ ] Call Sam", "done": true, "today": "2026-12-30" });
            shared.lock().unwrap().call("task_toggle", args).unwrap();
        }
    })
    .unwrap();
    assert_eq!(d.waiting(), 0);
    assert!(text(&s.root().join("To Do.md")).contains("- [x] Call Sam"));
    assert!(d.read("To Do.md").contains("- [x] Call Sam") && d.read("Later.md").len() == 50);
}

#[test]
fn an_empty_or_different_vault_changes_nothing() {
    let s = Setup::new();
    let mut d = Device::new(&s);
    d.sync(&s, &mut |_| {}).unwrap();
    let kept = s.dir.path().join("kept");
    fs::rename(s.root(), &kept).unwrap();
    fs::create_dir(s.root()).unwrap();
    assert!(d.sync(&s, &mut |_| {}).is_err());
    fs::remove_dir(s.root()).unwrap();
    assert!(d.sync(&s, &mut |_| {}).is_err());
    assert!(d.read("To Do.md").contains("Call Sam"));
    // The phone is a copy of this vault; another one opened on the computer isn't its.
    let other = Mac { root: kept, sources: s.sources.clone(), full: s.full.clone(), captures: Arc::default(), excluded: Arc::default() };
    let host = Host::quiet(other, s.dir.path().join("data"));
    host.start();
    let p = {
        let (code, _) = host.new_code().unwrap();
        pair(&format!("http://127.0.0.1:{}", host.port()), &code, "x").unwrap()
    };
    let mut link = Link::new(&format!("http://127.0.0.1:{}", host.port()), &p).unwrap();
    let e = sync(&d.phone, &d.hashes, &mut link, &s.staging(), &mut |_| {}).unwrap_err();
    assert!(e.to_string().contains("Another vault"), "{e}");
}

#[test]
fn switching_sources_off_takes_them_away() {
    let s = Setup::new();
    s.sources.store(true, Ordering::SeqCst);
    let mut d = Device::new(&s);
    d.sync(&s, &mut |_| {}).unwrap();
    assert_eq!(d.read("sources/Report.md"), "Long");
    s.sources.store(false, Ordering::SeqCst);
    d.sync(&s, &mut |_| {}).unwrap();
    assert!(d.phone.lock().unwrap().file("sources/Report.md").is_none());
    assert_eq!(text(&s.root().join("sources/Report.md")), "Long", "only the phone's");
}

#[test]
fn a_look_says_when_there_is_something_new() {
    let s = Setup::new();
    let mut link = s.link();
    link.list().unwrap();
    let seen = link.listed.clone();
    assert!(seen.is_some());
    assert_eq!(link.mark().unwrap(), seen);
    // Nothing the phone isn't sent counts.
    fs::write(s.root().join("sources/Report.md"), "Longer still").unwrap();
    assert_eq!(link.mark().unwrap(), seen);
    fs::write(s.root().join("People/Maya.md"), "Hello there").unwrap();
    assert_ne!(link.mark().unwrap(), seen);
}

const MAIL: &str = "sources/Email. Thread. Launch - 2026-12-30.md";
const PDF: &str = "sources/Plan.pdf";

/// A phone paired with a computer that has an email and a PDF waiting.
fn waiting() -> (Setup, Device) {
    let s = Setup::new();
    fs::write(s.root().join(MAIL), "From Maya").unwrap();
    fs::write(s.root().join(PDF), "%PDF").unwrap();
    *s.captures.lock().unwrap() = vec![capture(MAIL), capture(PDF)];
    let mut d = Device::new(&s);
    d.sync(&s, &mut |_| {}).unwrap();
    (s, d)
}

fn inbox(d: &Device) -> Vec<String> {
    let all = d.call("inbox_list", json!({}));
    all.as_array().unwrap().iter().filter(|i| i["kind"] == "capture").map(|i| i["path"].as_str().unwrap().to_string()).collect()
}

#[test]
fn what_waits_in_the_inbox_goes_though_sources_stay() {
    let (s, mut d) = waiting();
    assert_eq!(inbox(&d), [MAIL, PDF]);
    assert_eq!(d.read(MAIL), "From Maya");
    let has = |d: &Device, p: &str| d.phone.lock().unwrap().file(p).is_some();
    assert!(!has(&d, PDF), "named only");
    assert!(!has(&d, "sources/Report.md"));
    // Dealt with on the computer, it leaves the phone, its file too.
    s.captures.lock().unwrap().clear();
    d.sync(&s, &mut |_| {}).unwrap();
    assert!(inbox(&d).is_empty() && !has(&d, MAIL));
    assert_eq!(text(&s.root().join(MAIL)), "From Maya");
}

#[test]
fn captures_are_dealt_with_on_the_phone() {
    let (s, mut d) = waiting();
    let left = || s.captures.lock().unwrap().iter().map(|c| c.path.clone()).collect::<Vec<_>>();
    // Made a task, and undone.
    let from = json!({ "kind": "capture", "path": MAIL, "line": 0, "expected": "Email" });
    let to = json!({ "path": "To Do.md", "heading": "To Do", "line": "- [ ] Answer Maya" });
    let was = d.call("inbox_clarify", json!({ "from": from, "to": to, "label": "Made a next action" }));
    assert_eq!(inbox(&d), [PDF]);
    d.sync(&s, &mut |_| {}).unwrap();
    assert!(text(&s.root().join("To Do.md")).contains("- [ ] Answer Maya"));
    assert_eq!(left(), [PDF]);
    let mut back = was.clone();
    (back["text"], back["stamp"]) = (json!("Launch"), json!(""));
    d.call("inbox_unclarify", back);
    d.sync(&s, &mut |_| {}).unwrap();
    assert!(!text(&s.root().join("To Do.md")).contains("Answer Maya"));
    assert_eq!(left(), [PDF, MAIL]);
    assert_eq!(d.read(MAIL), "From Maya", "its file is back too");
    // Kept, undone before it's sent, and kept.
    for back in [false, true, false] {
        d.call("inbox_keep", json!({ "path": MAIL, "back": back }));
        assert_eq!(inbox(&d).len(), if back { 2 } else { 1 });
    }
    // To the Trash: one the phone has only the name of.
    for back in [false, true, false] {
        d.call("inbox_trash", json!({ "path": PDF, "back": back }));
        assert_eq!(inbox(&d).len(), usize::from(back));
    }
    d.sync(&s, &mut |_| {}).unwrap();
    assert!(inbox(&d).is_empty() && d.phone.lock().unwrap().problems().is_empty());
    assert!(s.root().join(MAIL).is_file() && !s.root().join(PDF).exists());
    // And one it has.
    *s.captures.lock().unwrap() = vec![capture(MAIL)];
    d.sync(&s, &mut |_| {}).unwrap();
    d.call("inbox_trash", json!({ "path": MAIL }));
    d.sync(&s, &mut |_| {}).unwrap();
    assert!(!s.root().join(MAIL).exists() && inbox(&d).is_empty());
}

#[test]
fn bookmarks_go_both_ways() {
    let (s, mut d) = waiting();
    let note = |p: &str| text(&s.root().join(p));
    std::fs::write(s.root().join(BOOKMARKS), "* [[Maya]]\n* [[Report]]\n* [[Gone]]\n").unwrap();
    d.sync(&s, &mut |_| {}).unwrap();
    let all = d.call("bookmarks", json!({}));
    let get = |k: &str| all.as_array().unwrap().iter().map(|b| b[k].clone()).collect::<Vec<_>>();
    assert_eq!(get("path"), [json!("People/Maya.md"), Value::Null, Value::Null]);
    assert_eq!(get("away"), [json!(false), json!(true), json!(false)]);
    // Away from the computer, which changes the list too.
    let was = d.call("bookmark_set", json!({ "path": "People/Maya.md", "on": false }));
    assert_eq!(was, json!({ "target": "Maya", "before": "Report" }));
    d.call("bookmark_set", json!({ "target": "Gone", "on": false }));
    std::fs::write(s.root().join(BOOKMARKS), "* [[Maya]]\n* [[Report]]\n* [[Gone]]\n* [[Added there]]\n").unwrap();
    d.sync(&s, &mut |_| {}).unwrap();
    assert_eq!(note(BOOKMARKS), "* [[Report]]\n* [[Added there]]\n");
    // Undo puts it back where it was.
    d.call("bookmark_set", json!({ "target": "Maya", "on": true, "before": "Report" }));
    d.sync(&s, &mut |_| {}).unwrap();
    assert_eq!(note(BOOKMARKS), "* [[Maya]]\n* [[Report]]\n* [[Added there]]\n");
    assert!(d.phone.lock().unwrap().problems().is_empty());
}

#[test]
fn what_was_opened_and_changed_last() {
    let (_s, d) = waiting();
    let r = d.call("files_recent", json!({ "opened": ["People/Maya.md", "Gone.md"], "changed": 3 }));
    let paths = |k: &str| r[k].as_array().unwrap().iter().map(|f| f["path"].as_str().unwrap().to_string()).collect::<Vec<_>>();
    assert_eq!(paths("opened"), ["People/Maya.md"]);
    assert!(!paths("changed").contains(&"People/Maya.md".to_string()) && paths("changed").len() <= 3);
}

#[test]
fn a_link_to_a_source_left_behind_says_where_it_is() {
    let (_s, d) = waiting();
    let to = d.call("links_resolve", json!({ "targets": ["Report", "sources/Report.md#Costs", "Plan.pdf", "Nowhere", "Maya"] }));
    assert_eq!(to, json!(["sources/Report", "sources/Report", "sources/Plan.pdf", null, "People/Maya.md"]));
    let why = |path: &str| {
        let e = d.phone.lock().unwrap().call("doc_read", json!({ "path": path })).unwrap_err();
        e["message"].as_str().unwrap().to_string()
    };
    assert!(why("sources/Report").starts_with("This is on your computer."));
    assert!(why(PDF).starts_with("This file is only on your computer."));
}

#[test]
fn folders_left_out_on_the_computer_are_left_out_on_the_phone() {
    let (s, mut d) = waiting();
    assert_eq!(d.read("People/Maya.md"), "Hello");
    let mut link = s.link();
    let seen = link.mark().unwrap();
    *s.excluded.lock().unwrap() = vec!["People".into()];
    assert_ne!(link.mark().unwrap(), seen, "the next look sees it");
    d.sync(&s, &mut |_| {}).unwrap();
    assert!(d.phone.lock().unwrap().file("People/Maya.md").is_none());
    assert_eq!(text(&s.root().join("People/Maya.md")), "Hello");
}

#[test]
fn an_older_computer_sends_no_captures() {
    let t: brainstead_sync::client::Theirs = serde_json::from_value(json!({ "vault": "v", "files": {}, "unread": [] })).unwrap();
    assert!(t.captures.is_empty() && t.elsewhere.is_empty());
}
