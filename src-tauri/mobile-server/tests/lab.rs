// Copyright © 2026 Wayne Davies. Free software under the GNU General Public License, version 3 or later.
// See LICENSE for the full text.
// SPDX-License-Identifier: GPL-3.0-or-later

//! The prototype's promises: the original is never changed, what's done offline goes across later,
//! an action that arrives twice is done once, and one that no longer fits is reported.

use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::time::SystemTime;

use brainstead_mobile_server::actions::{Action, Captured, Ledger, What};
use brainstead_mobile_server::{copies, sides, Lab, Options};
use serde_json::{json, Value};
use walkdir::WalkDir;

const PROJECT: &str = "Project. Orbit App launch.md";

struct Fixture {
    _tmp: tempfile::TempDir,
    source: PathBuf,
    data: PathBuf,
}

fn fixture() -> Fixture {
    let tmp = tempfile::tempdir().unwrap();
    let source = tmp.path().join("vault");
    let from = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../tests/fixtures/vault");
    for e in WalkDir::new(&from).into_iter().flatten().filter(|e| e.file_type().is_file()) {
        let to = source.join(e.path().strip_prefix(&from).unwrap());
        fs::create_dir_all(to.parent().unwrap()).unwrap();
        fs::copy(e.path(), to).unwrap();
    }
    Fixture { source, data: tmp.path().join("data"), _tmp: tmp }
}

impl Fixture {
    fn open(&self) -> Lab {
        Lab::open(Options { source: self.source.clone(), data: self.data.clone(), sources: true, fixture: true }).unwrap()
    }
    fn phone(&self, rel: &str) -> String {
        fs::read_to_string(sides(&self.data).0.join(rel)).unwrap()
    }
    fn desktop(&self, rel: &str) -> String {
        fs::read_to_string(sides(&self.data).1.join(rel)).unwrap()
    }
}

type Snapshot = BTreeMap<PathBuf, (Vec<u8>, SystemTime)>;

fn snapshot(root: &Path) -> Snapshot {
    let all = WalkDir::new(root).into_iter().flatten().filter(|e| e.file_type().is_file());
    all.map(|e| (e.path().to_path_buf(), (fs::read(e.path()).unwrap(), e.metadata().unwrap().modified().unwrap()))).collect()
}

fn texts(root: &Path) -> BTreeMap<PathBuf, Vec<u8>> {
    snapshot(root).into_iter().map(|(p, (b, _))| (p.strip_prefix(root).unwrap().to_path_buf(), b)).collect()
}

fn task(lab: &mut Lab, has: &str) -> Value {
    let all = lab.call("tasks_all", json!({})).unwrap();
    all.as_array()
        .unwrap()
        .iter()
        .find(|t| t["lineText"].as_str().unwrap().contains(has))
        .unwrap_or_else(|| panic!("no task “{has}”"))
        .clone()
}

fn tick(lab: &mut Lab, has: &str) -> Result<Value, Value> {
    let t = task(lab, has);
    lab.call("task_toggle", json!({ "path": t["path"], "line": t["line"], "lineText": t["lineText"], "done": true, "today": "2026-10-05" }))
}

fn offline(lab: &mut Lab, on: bool) -> Value {
    lab.call("lab_offline", json!({ "on": on })).unwrap()
}

fn capture(lab: &mut Lab, kind: &str, text: &str) {
    lab.call("capture", json!({ "kind": kind, "text": text, "stamp": "2026-10-05 09:00" })).unwrap();
}

#[test]
fn the_original_is_never_changed() {
    let f = fixture();
    let before = snapshot(&f.source);
    let mut lab = f.open();
    capture(&mut lab, "task", "Book the room");
    capture(&mut lab, "thought", "A quieter launch might be better.");
    tick(&mut lab, "Draft the launch comms").unwrap();
    offline(&mut lab, true);
    let t = task(&mut lab, "Call Sam");
    lab.call("lab_desktop_change", json!({ "path": t["path"], "line": t["line"], "lineText": t["lineText"] })).unwrap();
    lab.call("lab_desktop_change", json!({ "path": "Idea. Launch prep.md" })).unwrap();
    tick(&mut lab, "Call Sam").unwrap();
    offline(&mut lab, false);
    lab.call("lab_sync", json!({})).unwrap();
    lab.call("lab_restart", json!({})).unwrap();
    assert_eq!(before, snapshot(&f.source));
}

#[test]
fn a_change_made_online_reaches_the_desktop_at_once() {
    let f = fixture();
    let mut lab = f.open();
    tick(&mut lab, "Draft the launch comms").unwrap();
    assert!(f.desktop(PROJECT).contains("- [x] Draft the launch comms [effort:: 1h30m] ✅ 2026-10-05"));
    assert_eq!(f.phone(PROJECT), f.desktop(PROJECT));
}

#[test]
fn offline_changes_wait_then_go_across_in_order() {
    let f = fixture();
    let mut lab = f.open();
    offline(&mut lab, true);
    capture(&mut lab, "task", "Book the room");
    // A task captured on the phone and finished there before the desktop has heard of it.
    tick(&mut lab, "Book the room").unwrap();
    capture(&mut lab, "thought", "A quieter launch might be better.");
    assert!(!f.desktop("Me. To Do List.md").contains("Book the room"));
    assert_eq!(lab.call("lab_sync", json!({})).unwrap_err()["code"], "offline");
    assert_eq!(lab.call("lab_status", json!({})).unwrap()["queue"].as_array().unwrap().len(), 3);

    let s = offline(&mut lab, false);
    assert_eq!(s["queue"], json!([]));
    assert_eq!(s["problems"], json!([]));
    assert!(f.desktop("Me. To Do List.md").contains("- [x] Book the room ✅ 2026-10-05"));
    assert!(f.desktop("Me. Scratchpad.md").contains("## 2026-10-05 09:00\n\nA quieter launch might be better."));
    let (phone, desktop) = sides(&f.data);
    assert_eq!(texts(&phone), texts(&desktop));
}

#[test]
fn what_waits_survives_a_restart_of_the_server() {
    let f = fixture();
    let mut lab = f.open();
    offline(&mut lab, true);
    capture(&mut lab, "task", "Book the room");
    drop(lab);
    let mut lab = f.open();
    let s = lab.call("lab_status", json!({})).unwrap();
    assert_eq!(s["queue"][0]["label"], "Captured “Book the room”");
    offline(&mut lab, false);
    assert_eq!(f.desktop("Me. To Do List.md").matches("Book the room").count(), 1);
}

#[test]
fn an_action_that_arrives_twice_is_done_once() {
    let f = fixture();
    drop(f.open());
    let desktop = sides(&f.data).1;
    let a = Action {
        id: "1".into(),
        at: 0,
        label: "Captured “Book the room”".into(),
        what: What::Capture { what: Captured::Task, text: "Book the room".into(), stamp: String::new() },
    };
    let mut ledger = Ledger::default();
    let first = ledger.receive(&desktop, &a, 1).unwrap();
    let again = ledger.receive(&desktop, &a, 2).unwrap();
    assert_eq!(first, again);
    assert_eq!(f.desktop("Me. To Do List.md").matches("Book the room").count(), 1);
}

#[test]
fn a_task_changed_on_the_desktop_is_reported_and_kept_as_the_desktop_has_it() {
    let f = fixture();
    let mut lab = f.open();
    offline(&mut lab, true);
    tick(&mut lab, "Call Sam").unwrap();
    // The panel names the task as the phone now shows it.
    let t = task(&mut lab, "Call Sam");
    assert_eq!(t["done"], true);
    lab.call("lab_desktop_change", json!({ "path": t["path"], "line": t["line"], "lineText": t["lineText"] })).unwrap();
    let s = offline(&mut lab, false);
    assert_eq!(s["problems"].as_array().unwrap().len(), 1);
    assert_eq!(s["problems"][0]["label"], "Ticked “Call Sam about the launch date”");
    let t = task(&mut lab, "Call Sam");
    assert_eq!(t["done"], false);
    assert!(t["lineText"].as_str().unwrap().starts_with("- [ ] (Edited on the desktop) Call Sam"));
    let s = lab.call("lab_dismiss", json!({ "id": s["problems"][0]["id"] })).unwrap();
    assert_eq!(s["problems"], json!([]));
}

#[test]
fn the_desktops_changes_come_over_with_a_sync() {
    let f = fixture();
    let mut lab = f.open();
    let (phone, desktop) = sides(&f.data);
    lab.call("lab_desktop_change", json!({ "path": "Idea. Launch prep.md" })).unwrap();
    fs::remove_file(desktop.join("Sprint 2.md")).unwrap();
    fs::write(desktop.join("Idea. New one.md"), "A zebra crossing.\n").unwrap();
    lab.call("lab_sync", json!({})).unwrap();
    assert_eq!(texts(&phone), texts(&desktop));
    let r = lab.call("search", json!({ "req": { "q": "zebra" } })).unwrap();
    assert_eq!(r["hits"][0]["file"]["path"], "Idea. New one.md");
}

#[test]
fn an_empty_desktop_never_empties_the_phone() {
    let f = fixture();
    let mut lab = f.open();
    let (phone, desktop) = sides(&f.data);
    let before = texts(&phone);
    fs::remove_dir_all(&desktop).unwrap();
    fs::create_dir(&desktop).unwrap();
    assert!(lab.call("lab_sync", json!({})).is_err());
    assert_eq!(before, texts(&phone));
}

#[test]
fn sources_are_left_out_unless_asked_for() {
    let f = fixture();
    let to = f.data.join("x");
    copies::copy_vault(&f.source, &to, false).unwrap();
    assert!(!to.join("sources").exists());
    assert!(to.join("wiki").exists());
}

#[test]
fn the_copies_stay_out_of_the_vault_and_clean_only_deletes_its_own() {
    let f = fixture();
    let before = snapshot(&f.source);
    let inside = Options { source: f.source.clone(), data: f.source.join("a/b"), sources: true, fixture: true };
    assert!(Lab::open(inside).is_err());
    assert!(!f.source.join("a").exists());
    assert!(copies::clean(&f.source).is_err());
    assert_eq!(before, snapshot(&f.source));
    drop(f.open());
    assert_eq!(copies::clean(&f.data), Ok(true));
    assert!(!f.data.exists());
}

#[test]
fn paths_stay_in_the_copy() {
    let root = Path::new("/v");
    for bad in ["../x.md", "/etc/passwd", "a/../../x.md", ".obsidian/x.md", "a/.b/c.md", "", "a\\..\\x.md"] {
        assert_eq!(copies::inside(root, bad), None, "{bad}");
    }
    assert_eq!(copies::inside(root, "wiki/a b.md"), Some(PathBuf::from("/v/wiki/a b.md")));
}

fn thought(lab: &mut Lab) -> Value {
    let all = lab.call("inbox_list", json!({})).unwrap();
    all.as_array().unwrap().iter().find(|i| i["kind"] == "thought").unwrap().clone()
}

fn from(i: &Value) -> Value {
    let expected = if i["kind"] == "thought" { &i["block"] } else { &i["lineText"] };
    json!({ "kind": i["kind"], "path": i["path"], "line": i["line"], "expected": expected })
}

fn clarify(lab: &mut Lab, i: &Value, to: Value) -> Result<Value, Value> {
    lab.call("inbox_clarify", json!({ "from": from(i), "to": to, "label": "Clarified" }))
}

fn unclarify(lab: &mut Lab, i: &Value, mut done: Value) {
    done["text"] = i["text"].clone();
    done["stamp"] = json!(i["stamp"].as_str().unwrap_or_default());
    lab.call("inbox_unclarify", done).unwrap();
}

#[test]
fn a_thought_becomes_a_task_on_both_sides_and_undo_puts_it_back() {
    let f = fixture();
    let mut lab = f.open();
    for (path, heading) in
        [("Project. Orbit App launch.md", json!("Next actions")), ("Me. To Do List.md", json!("To Do")), ("Me. To Do List.md", Value::Null)]
    {
        let i = thought(&mut lab);
        let made = clarify(&mut lab, &i, json!({ "path": path, "heading": heading, "line": "- [ ] Clarified words" })).unwrap();
        for at in [f.phone(path), f.desktop(path)] {
            assert_eq!(at.lines().nth(made["made"]["line"].as_u64().unwrap() as usize), Some("- [ ] Clarified words"));
        }
        assert_ne!(thought(&mut lab)["block"], i["block"]);
        assert_eq!(f.phone("Me. Scratchpad.md"), f.desktop("Me. Scratchpad.md"));
        unclarify(&mut lab, &i, made);
        assert!(!f.desktop(path).contains("Clarified words"));
        assert_eq!(thought(&mut lab)["text"], i["text"]);
        assert_eq!(thought(&mut lab)["stamp"], i["stamp"]);
    }
}

#[test]
fn a_thought_already_gone_from_the_desktop_makes_no_task_there() {
    let f = fixture();
    let mut lab = f.open();
    let i = thought(&mut lab);
    offline(&mut lab, true);
    clarify(&mut lab, &i, json!({ "path": "Me. To Do List.md", "heading": "To Do", "line": "- [ ] Clarified words" })).unwrap();
    let pad = sides(&f.data).1.join("Me. Scratchpad.md");
    fs::write(&pad, f.desktop("Me. Scratchpad.md").replace(i["block"].as_str().unwrap(), "")).unwrap();
    let before = f.desktop("Me. To Do List.md");
    let s = offline(&mut lab, false);
    assert_eq!(s["problems"].as_array().unwrap().len(), 1);
    assert_eq!(f.desktop("Me. To Do List.md"), before);
    assert_eq!(f.phone("Me. To Do List.md"), before);
}

#[test]
fn a_tasks_project_and_contexts_change_on_both_sides() {
    let f = fixture();
    let mut lab = f.open();
    let args = |t: &Value| json!({ "path": t["path"], "line": t["line"], "lineText": t["lineText"] });
    let with = |mut a: Value, k: &str, v: Value| {
        a[k] = v;
        a
    };
    let t = task(&mut lab, "Order the parts");
    let r = lab.call("task_set_project", with(args(&t), "projectPath", json!("Project. Garden.md"))).unwrap();
    assert!(r["lineText"].as_str().unwrap().contains("[[Project. Garden]]"));
    // Another in its place, not as well.
    let t = task(&mut lab, "Order the parts");
    assert_eq!(t["project"], "Project. Garden.md");
    lab.call("task_set_project", with(args(&t), "projectPath", json!("Project. Orbit App launch.md"))).unwrap();
    let t = task(&mut lab, "Order the parts");
    assert_eq!(t["project"], "Project. Orbit App launch.md");
    assert!(!t["lineText"].as_str().unwrap().contains("Garden"));
    lab.call("task_set_contexts", with(args(&t), "contexts", json!(["calls"]))).unwrap();
    let t = task(&mut lab, "Order the parts");
    assert_eq!(t["contexts"], json!(["calls"]));
    let path = t["path"].as_str().unwrap();
    assert!(f.desktop(path).contains(t["lineText"].as_str().unwrap()));
    assert!(lab.call("task_set_project", with(args(&t), "projectPath", json!("Me. To Do List.md"))).is_err());
}

#[test]
fn a_next_action_added_to_a_project_reaches_the_desktop() {
    let f = fixture();
    let mut lab = f.open();
    let path = "Project. Orbit App launch.md";
    let r = lab.call("project_add_task", json!({ "path": path, "text": "Ring the  venue", "heading": "Next actions" })).unwrap();
    assert_eq!(f.desktop(path).lines().nth(r["line"].as_u64().unwrap() as usize), Some("- [ ] Ring the venue"));
    assert_eq!(f.desktop(path), f.phone(path));
}

#[test]
fn a_thoughts_words_are_saved_on_both_sides() {
    let f = fixture();
    let mut lab = f.open();
    let i = thought(&mut lab);
    let r = lab.call("inbox_rewrite", json!({ "line": i["line"], "expected": i["block"], "text": "Other words\nin two lines" })).unwrap();
    let now = thought(&mut lab);
    assert_eq!((&now["text"], &now["stamp"], &now["block"]), (&json!("Other words\nin two lines"), &i["stamp"], &r["block"]));
    assert_eq!(f.phone("Me. Scratchpad.md"), f.desktop("Me. Scratchpad.md"));
    assert!(lab.call("inbox_rewrite", json!({ "line": i["line"], "expected": i["block"], "text": "Late" })).is_err());
}

#[test]
fn a_new_project_takes_the_item_and_undo_takes_the_project() {
    let f = fixture();
    let mut lab = f.open();
    let path = "Project. Launch video.md";
    let project = json!({ "name": "Launch video", "area": "Work", "outcome": "It's out" });
    let i = thought(&mut lab);
    let done = lab.call("inbox_clarify", json!({ "from": from(&i), "to": null, "project": project, "label": "Made" })).unwrap();
    assert_eq!(f.desktop(path), f.phone(path));
    assert_ne!(thought(&mut lab)["block"], i["block"]);
    unclarify(&mut lab, &i, done);
    assert!(!sides(&f.data).0.join(path).exists() && !sides(&f.data).1.join(path).exists());
    assert_eq!(thought(&mut lab)["text"], i["text"]);
    // A task goes into it; a name that's taken changes nothing.
    let all = lab.call("inbox_list", json!({})).unwrap();
    let t = all.as_array().unwrap().iter().find(|i| i["kind"] == "task").unwrap().clone();
    let to = json!({ "path": "", "heading": "Next actions", "line": "- [ ] Film it" });
    let taken = json!({ "name": "Garden", "area": null, "outcome": null });
    let before = f.phone("Me. To Do List.md");
    assert!(lab.call("inbox_clarify", json!({ "from": from(&t), "to": to, "project": taken, "label": "Made" })).is_err());
    assert_eq!(f.phone("Me. To Do List.md"), before);
    let done = lab.call("inbox_clarify", json!({ "from": from(&t), "to": to, "project": project, "label": "Made" })).unwrap();
    assert!(f.desktop(path).contains("- [ ] Film it"));
    unclarify(&mut lab, &t, done);
    assert!(!sides(&f.data).1.join(path).exists());
}

#[test]
fn an_item_filed_as_reference_is_in_the_note_and_undo_takes_it_out() {
    let f = fixture();
    let mut lab = f.open();
    let i = thought(&mut lab);
    let path = "Project. Garden.md";
    let before = f.desktop(path);
    let done = lab.call("inbox_file", json!({ "from": from(&i), "path": path, "text": "Two\nlines" })).unwrap();
    assert!(f.desktop(path).ends_with("\n- Two lines\n"));
    assert_eq!(f.desktop(path), f.phone(path));
    assert_ne!(thought(&mut lab)["block"], i["block"]);
    unclarify(&mut lab, &i, done);
    assert_eq!(f.desktop(path), before);
    assert_eq!(thought(&mut lab)["text"], i["text"]);
    // A new note; a name that's taken, or is no name, changes nothing.
    let i = thought(&mut lab);
    let done = lab.call("inbox_file", json!({ "from": from(&i), "title": "Door: codes", "text": "Two\nlines" })).unwrap();
    assert_eq!(f.desktop("Door codes.md"), "Two\nlines\n");
    unclarify(&mut lab, &i, done);
    assert!(!sides(&f.data).0.join("Door codes.md").exists() && !sides(&f.data).1.join("Door codes.md").exists());
    let i = thought(&mut lab);
    for title in ["Project. Garden", " / "] {
        assert!(lab.call("inbox_file", json!({ "from": from(&i), "title": title, "text": "x" })).is_err());
    }
    assert_eq!(f.desktop(path), before);
    assert_eq!(thought(&mut lab)["block"], i["block"]);
}

#[test]
fn an_initiatives_action_is_marked_on_its_page() {
    let f = fixture();
    let page = "wiki/initiatives/Orbit App.md";
    fs::create_dir_all(f.source.join("wiki/initiatives")).unwrap();
    fs::write(f.source.join(page), "# Orbit App\n\n## Actions\n\n- Book the hall [owner:: me] [due:: 2026-10-09] ^a-1\n").unwrap();
    let mut lab = f.open();
    let get = |lab: &mut Lab| {
        let all = lab.call("inbox_list", json!({})).unwrap();
        all.as_array().unwrap().iter().find(|i| i["kind"] == "action").cloned()
    };
    let i = get(&mut lab).expect("the action is in the Inbox");
    let before = f.desktop(page);
    let to = json!({ "path": "Me. To Do List.md", "heading": "To Do", "line": "- [ ] Book the hall" });
    let done = lab
        .call("inbox_clarify", json!({ "from": from(&i), "to": to, "change": { "task": "[[Me. To Do List]]" }, "label": "Made" }))
        .unwrap();
    assert!(get(&mut lab).is_none());
    assert!(f.desktop(page).contains("Me. To Do List") && f.desktop("Me. To Do List.md").contains("- [ ] Book the hall"));
    unclarify(&mut lab, &i, done);
    assert_eq!(f.desktop(page), before);
    assert!(!f.desktop("Me. To Do List.md").contains("Book the hall"));
    lab.call(
        "initiative_action_set",
        json!({ "path": page, "line": i["line"], "lineText": i["lineText"], "change": { "text": "Book the big hall" } }),
    )
    .unwrap();
    assert_eq!(get(&mut lab).unwrap()["text"], "Book the big hall");
    assert_eq!(f.desktop(page), before.replace("the hall [owner:: me]", "the big hall [owner:: me] [status:: open]"));
}

fn project(lab: &mut Lab, path: &str) -> Option<Value> {
    let all = lab.call("projects_list", json!({})).unwrap();
    all.as_array().unwrap().iter().find(|p| p["path"] == path).cloned()
}

#[test]
fn a_projects_details_change_on_both_sides() {
    let f = fixture();
    let mut lab = f.open();
    let path = "Project. Orbit App launch.md";
    let before = f.desktop(path);
    let was = project(&mut lab, path).unwrap();
    for (key, value) in [("status", "on-hold"), ("area", "Personal"), ("outcome", "It: is out")] {
        lab.call("project_set", json!({ "path": path, "key": key, "value": value })).unwrap();
        assert_eq!(project(&mut lab, path).unwrap()[key], value);
        assert_eq!(f.desktop(path), f.phone(path));
        lab.call("project_set", json!({ "path": path, "key": key, "value": was[key] })).unwrap();
    }
    assert_eq!(f.desktop(path), before);
    assert!(lab.call("project_set", json!({ "path": path, "key": "status", "value": "lost" })).is_err());
    assert!(lab.call("project_set", json!({ "path": path, "key": "tags", "value": "x" })).is_err());
    // Changed on the desktop first: its value stays, and the phone says so.
    lab.call("lab_offline", json!({ "on": true })).unwrap();
    lab.call("project_set", json!({ "path": path, "key": "area", "value": "Mine" })).unwrap();
    let theirs = sides(&f.data).1.join(path);
    fs::write(&theirs, before.replace("area: Work", "area: Theirs")).unwrap();
    lab.call("lab_offline", json!({ "on": false })).unwrap();
    assert_eq!(project(&mut lab, path).unwrap()["area"], "Theirs");
    assert_eq!(lab.call("lab_status", json!({})).unwrap()["problems"].as_array().unwrap().len(), 1);
}

#[test]
fn a_project_renamed_takes_its_links_along_and_comes_back() {
    let f = fixture();
    let mut lab = f.open();
    let (path, to) = ("Project. Orbit App launch.md", "Project. Orbit App go-live.md");
    let all = |root: &Path| -> Vec<(String, String)> {
        let mut v: Vec<_> = WalkDir::new(root)
            .into_iter()
            .flatten()
            .filter(|e| e.path().extension().is_some_and(|x| x == "md"))
            .map(|e| (e.path().strip_prefix(root).unwrap().display().to_string(), fs::read_to_string(e.path()).unwrap()))
            .collect();
        v.sort();
        v
    };
    let before = all(&sides(&f.data).1);
    let was = project(&mut lab, path).unwrap();
    lab.call("lab_offline", json!({ "on": true })).unwrap();
    lab.call("project_rename", json!({ "path": path, "to": to })).unwrap();
    lab.call("project_add_task", json!({ "path": to, "text": "After the rename", "heading": "Next actions" })).unwrap();
    lab.call("lab_offline", json!({ "on": false })).unwrap();
    let now = project(&mut lab, to).unwrap();
    assert_eq!(now["links"], was["links"]);
    assert_eq!(now["next"].as_u64(), was["next"].as_u64().map(|n| n + 1));
    assert!(project(&mut lab, path).is_none() && !sides(&f.data).1.join(path).exists());
    assert_eq!(all(&sides(&f.data).1), all(&sides(&f.data).0));
    assert!(lab.call("project_rename", json!({ "path": to, "to": "Project. Garden.md" })).is_err());
    let text = f.phone(to);
    let line = text.lines().position(|l| l == "- [ ] After the rename").unwrap();
    lab.call("task_replace", json!({ "path": to, "line": line, "lineText": "- [ ] After the rename", "lines": [], "label": "Deleted" }))
        .unwrap();
    lab.call("project_rename", json!({ "path": to, "to": path })).unwrap();
    assert_eq!(all(&sides(&f.data).1), before);
}

#[test]
fn a_project_goes_to_the_trash_and_back() {
    let f = fixture();
    let mut lab = f.open();
    let path = "Project. Garden.md";
    let before = f.desktop(path);
    lab.call("project_trash", json!({ "path": path })).unwrap();
    assert!(project(&mut lab, path).is_none());
    assert!(!sides(&f.data).1.join(path).exists() && !sides(&f.data).0.join(path).exists());
    lab.call("project_restore", json!({ "path": path })).unwrap();
    assert_eq!((f.desktop(path), f.phone(path)), (before.clone(), before));
    assert!(project(&mut lab, path).is_some());
}

#[test]
fn a_tasks_effort_is_set_and_cleared() {
    let f = fixture();
    let mut lab = f.open();
    let path = "Project. Garden.md";
    let text = f.phone(path);
    let (line, was) = text.lines().enumerate().find(|(_, l)| l.starts_with("- [ ] ")).unwrap();
    let r = lab.call("task_set_effort", json!({ "path": path, "line": line, "lineText": was, "effort": "2h" })).unwrap();
    assert!(r["lineText"].as_str().unwrap().contains("[effort:: 2h]") && f.desktop(path).contains(r["lineText"].as_str().unwrap()));
    let r = lab.call("task_set_effort", json!({ "path": path, "line": line, "lineText": r["lineText"], "effort": null })).unwrap();
    assert!(!r["lineText"].as_str().unwrap().contains("effort"));
}

#[test]
fn a_deleted_task_goes_back_where_it_was() {
    let f = fixture();
    let mut lab = f.open();
    let before = f.desktop(PROJECT);
    let (line, was) = before.lines().enumerate().find(|(_, l)| l.starts_with("- [ ] ")).unwrap();
    let task = json!({ "path": PROJECT, "line": line, "lineText": was });
    let with = |extra: Value| {
        let mut v = task.clone();
        v.as_object_mut().unwrap().extend(extra.as_object().unwrap().clone());
        v
    };
    let around = lab.call("task_around", task.clone()).unwrap();
    lab.call("task_replace", with(json!({ "lines": [], "label": "Deleted" }))).unwrap();
    assert!(!f.desktop(PROJECT).contains(was) && !f.phone(PROJECT).contains(was));
    lab.call("task_put_back", with(json!({ "around": around }))).unwrap();
    assert_eq!((f.desktop(PROJECT), f.phone(PROJECT)), (before.clone(), before));
}
