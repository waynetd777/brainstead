// Copyright © 2026 Wayne Davies. Free software under the GNU General Public License, version 3 or later.
// See LICENSE for the full text.
// SPDX-License-Identifier: GPL-3.0-or-later

//! The phone's side of the app: its copy of the vault, what was done to it that the desktop hasn't
//! heard of yet, and the commands its pages call. `Phone::call` answers the same command names as the
//! desktop app's Tauri commands, so the pages use `src/api.ts` as it is. Both the mobile app and the
//! browser prototype's server run it.

use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};

use brainstead_core::assets::Assets;
use brainstead_core::dataview::{parse_page, DvLink, DvPage};
use brainstead_core::inbox::InboxItem;
use brainstead_core::index::Index;
use brainstead_core::initiatives::{self, ActionEdit};
use brainstead_core::lists::{self, BOOKMARKS};
use brainstead_core::tasks::{in_quote, parse_line};
use brainstead_core::vault::Vault;
use brainstead_core::write::{self, Around, DateKind, WriteError};
use brainstead_core::{filename, inbox, links, projects};
use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use crate::actions::{self, Action, Captured, Filed, Kind, Landing, Made, MadeProject, NewProject, Received, Waiting, What};
use crate::files::{inside, name_mark, Capture, List};
use crate::now_ms;

/// An action the desktop didn't do, kept on the phone until it's dismissed.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Problem {
    pub id: String,
    pub label: String,
    pub message: String,
    pub at: i64,
}

/// What the phone keeps beside the notes, so a restart carries on where it was.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
struct State {
    /// When the copy was made: the start of every action's id.
    made_at: i64,
    next: u64,
    last_sync: Option<i64>,
    /// Done here, not yet sent.
    queue: Vec<Action>,
    problems: Vec<Problem>,
    /// Which of the computer's vaults this is a copy of.
    vault: Option<String>,
    /// What waits in the computer's Inbox from `sources/`, as of the last sync, and those of them
    /// dealt with here since.
    captures: Vec<Capture>,
    settled: Vec<String>,
    /// The sources that stayed on the computer (`files::name_mark`).
    elsewhere: HashSet<String>,
    /// How many files the computer couldn't read.
    unread: usize,
}

pub struct Phone {
    /// Where `State` is kept.
    file: PathBuf,
    state: State,
    vault: Vault,
    index: Index,
    assets: Assets,
    /// Goes up with every change (Dataview's page generation).
    gen: u64,
}

pub fn io(message: impl ToString) -> Value {
    json!({ "code": "io", "message": message.to_string() })
}

fn action_line(path: &str, line: &str, change: &ActionEdit) -> Result<String, Value> {
    if !initiatives::is_initiative(path) {
        return Err(io("Not an initiative."));
    }
    initiatives::with_action_line(line, change).map_err(io)
}

pub fn write_error(e: WriteError) -> Value {
    let code = match e {
        WriteError::Stale(_) => "stale",
        WriteError::Conflict(_) => "conflict",
        WriteError::NotFound(_) => "not-found",
        WriteError::Invalid(_) => "invalid",
        WriteError::Io(_) => "io",
        WriteError::Exists(_) => "exists",
        WriteError::Changed { .. } => "changed",
    };
    json!({ "code": code, "message": e.to_string() })
}

pub fn take<T: DeserializeOwned>(args: Value) -> Result<T, Value> {
    serde_json::from_value(args).map_err(io)
}

fn give<T: Serialize>(v: T) -> Result<Value, Value> {
    serde_json::to_value(v).map_err(io)
}

/// What starts a task's fields: its dates, priority and the rest, a tag, or an effort.
const FIELDS: [&str; 19] =
    ["📅", "📆", "🗓", "⏳", "⌛", "🛫", "➕", "✅", "❌", "🔺", "⏫", "🔼", "🔽", "⏬", "🔁", "🏁", "⛔", "🆔", "[effort::"];

/// A task as an action's label shows it: its words, up to its first field or tag.
fn task_name(line: &str) -> String {
    let t = parse_line(line, 0).map_or_else(|| line.trim().to_string(), |t| t.text);
    let field = |w: &str| FIELDS.iter().any(|f| w.starts_with(f)) || (w.starts_with('#') && w.len() > 1);
    let words = t.split_whitespace().take_while(|w| !field(w)).collect::<Vec<_>>().join(" ");
    let t = if words.is_empty() { t } else { words };
    match t.char_indices().nth(60) {
        Some((i, _)) => format!("{}…", t[..i].trim_end()),
        None => t,
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct TaskArgs {
    path: String,
    line: usize,
    line_text: String,
}

#[derive(Deserialize)]
struct PathArg {
    path: String,
}

impl Phone {
    /// Opens the copy at `root`, with what goes beside it in `file`. `index` is where the index is
    /// kept; without it, it's made again each time.
    pub fn open(root: PathBuf, file: PathBuf, index: Option<&Path>) -> Result<Phone, String> {
        let mut state: State = match fs::read(&file) {
            // Unreadable state is said, not written over: it holds what hasn't been sent.
            Ok(b) => serde_json::from_slice(&b).map_err(|e| format!("{} can't be read: {e}", file.display()))?,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => State::default(),
            Err(e) => return Err(format!("{} can't be read: {e}", file.display())),
        };
        if state.made_at == 0 {
            state.made_at = now_ms();
        }
        fs::create_dir_all(&root).map_err(|e| e.to_string())?;
        let vault = Vault::new(root, Vec::new());
        let mut index = match index {
            Some(p) => Index::open(p)?,
            None => Index::open_in_memory()?,
        };
        index.sync(&vault)?;
        let assets = Assets::scan(&vault.root, &[]);
        let phone = Phone { file, state, vault, index, assets, gen: 1 };
        phone.keep()?;
        Ok(phone)
    }

    pub fn root(&self) -> &Path {
        &self.vault.root
    }

    fn keep(&self) -> Result<(), String> {
        let text = serde_json::to_vec_pretty(&self.state).map_err(|e| e.to_string())?;
        write::write_atomic(&self.file, &text, false).map_err(|e| e.to_string())
    }

    /// The index and the image list, after these files changed on the phone.
    pub fn refresh(&mut self, rels: &[String]) -> Result<(), String> {
        if rels.is_empty() {
            return Ok(());
        }
        let paths: Vec<PathBuf> = rels.iter().map(|r| self.vault.root.join(r)).collect();
        self.index.refresh(&self.vault, &paths)?;
        if rels.iter().any(|r| !brainstead_core::vault::is_note_ext(r)) {
            self.assets = Assets::scan(&self.vault.root, &[]);
        }
        self.gen += 1;
        Ok(())
    }

    /// Does an action on the phone and queues it for the desktop. Returns the line it left the task at.
    fn act(&mut self, label: String, what: What) -> Result<usize, Value> {
        self.state.next += 1;
        let a = Action { id: format!("{}-{}", self.state.made_at, self.state.next), at: now_ms(), label, what };
        // A capture too long to send, or not a note, is in the Inbox by name only: the computer has the file.
        let named = |p: &String| self.state.captures.iter().any(|c| c.path == *p) && !self.in_copy(p);
        let line = match &a.what {
            What::Trash { path } if named(path) => 0,
            What::Restore { path } if named(path) && self.state.settled.contains(path) => 0,
            _ => a.apply(&self.vault.root, Some(&self.index)).map_err(write_error)?,
        };
        let out = match &a.what {
            What::Trash { path } => Some((path.clone(), true)),
            What::Restore { path } => Some((path.clone(), false)),
            w => w.settles().map(|(p, out)| (p.to_string(), out)),
        };
        if let Some((path, out)) = out.filter(|(p, _)| self.state.captures.iter().any(|c| c.path == *p)) {
            self.state.settled.retain(|p| *p != path);
            if out {
                self.state.settled.push(path);
            }
        }
        let paths = a.paths();
        self.state.queue.push(a);
        self.keep().map_err(io)?;
        self.refresh(&paths).map_err(io)?;
        Ok(line)
    }

    /// What the desktop hasn't answered for, oldest first.
    pub fn queue(&self) -> &[Action] {
        &self.state.queue
    }

    pub fn problems(&self) -> &[Problem] {
        &self.state.problems
    }

    pub fn dismiss(&mut self, id: &str) -> Result<(), String> {
        self.state.problems.retain(|p| p.id != id);
        self.keep()
    }

    pub fn last_sync(&self) -> Option<i64> {
        self.state.last_sync
    }

    /// The desktop has answered for these, the first of the queue. One it didn't do is a problem, said
    /// until it's dismissed.
    pub fn answered(&mut self, sent: &[Action], answers: Vec<Received>) -> Result<(), String> {
        for (a, r) in sent.iter().zip(answers) {
            if let Some(message) = r.problem {
                self.state.problems.push(Problem { id: a.id.clone(), label: a.label.clone(), message, at: now_ms() });
            }
            self.state.queue.retain(|q| q.id != a.id);
        }
        self.keep()
    }

    /// What the computer says beside its files. Nothing done here waits to be sent, so what it lists is
    /// what's still to deal with. True when it's news.
    pub fn told(&mut self, captures: &[Capture], elsewhere: &[String], unread: usize) -> Result<bool, String> {
        let s = &mut self.state;
        let news = s.captures != captures || !s.settled.is_empty() || s.elsewhere.len() != elsewhere.len() || s.unread != unread;
        (s.captures, s.settled, s.unread) = (captures.to_vec(), Vec::new(), unread);
        s.elsewhere = elsewhere.iter().cloned().collect();
        self.keep().map(|()| news)
    }

    /// How many files the computer couldn't read at the last sync.
    pub fn unread(&self) -> usize {
        self.state.unread
    }

    fn in_copy(&self, rel: &str) -> bool {
        inside(&self.vault.root, rel).is_some_and(|p| p.is_file())
    }

    fn captures(&self) -> impl Iterator<Item = InboxItem> + '_ {
        self.state.captures.iter().filter(|c| !self.state.settled.contains(&c.path)).map(|c| InboxItem {
            kind: "capture",
            text: c.path.rsplit('/').next().unwrap_or(&c.path).trim_end_matches(".md").to_string(),
            path: c.path.clone(),
            line: 0,
            line_text: c.what.clone(),
            stamp: c.stamp.clone(),
            block: None,
            action: None,
        })
    }

    /// The bookmarks note's text.
    fn bookmarked(&self) -> String {
        fs::read_to_string(self.vault.root.join(BOOKMARKS)).unwrap_or_default()
    }

    /// Where a link goes when it's to a source that stayed on the computer: opened, it says so.
    fn elsewhere(&self, link: &str) -> Option<String> {
        let name = link.split(['#', '|']).next().unwrap_or(link);
        let name = name.rsplit('/').next().unwrap_or(name).trim();
        self.state.elsewhere.contains(&name_mark(name)).then(|| format!("sources/{}", name.strip_suffix(".md").unwrap_or(name)))
    }

    /// The copy is the desktop's as of now.
    pub fn synced(&mut self) -> Result<(), String> {
        self.state.last_sync = Some(now_ms());
        self.keep()
    }

    /// Remembers which vault this is a copy of; false when it's a copy of another one.
    pub fn is_of(&mut self, vault: &str) -> Result<bool, String> {
        if let Some(v) = &self.state.vault {
            return Ok(v == vault);
        }
        self.state.vault = Some(vault.into());
        self.keep().map(|()| true)
    }

    /// Takes the desktop's files: `new` from `staging`, each there under its hash, and `gone` away.
    pub fn take(&mut self, new: &List, staging: &Path, gone: &[String]) -> Result<(), String> {
        let root = self.vault.root.clone();
        let mut changed = Vec::new();
        let out = (|| {
            // First, so that a name whose capitals changed isn't deleted after it's written.
            for rel in gone {
                let p = inside(&root, rel).ok_or("Not a path in the vault.")?;
                match fs::remove_file(&p) {
                    Err(e) if e.kind() != std::io::ErrorKind::NotFound => return Err(format!("Couldn't remove {rel}: {e}")),
                    _ => changed.push(rel.clone()),
                }
                // Folders left empty go too.
                let mut up = p.parent();
                while let Some(d) = up.filter(|d| *d != root && fs::remove_dir(d).is_ok()) {
                    up = d.parent();
                }
            }
            for (rel, l) in new {
                let to = inside(&root, rel).ok_or("Not a path in the vault.")?;
                let err = |e: std::io::Error| format!("Couldn't save {rel}: {e}");
                fs::create_dir_all(to.parent().unwrap_or(&root)).map_err(err)?;
                // Beside the other, so the last step is a rename: a note is never half written.
                let part = staging.join("placing");
                fs::copy(staging.join(&l.v), &part).map_err(err)?;
                let at = std::time::UNIX_EPOCH + std::time::Duration::from_millis(u64::try_from(l.t).unwrap_or(0));
                fs::File::options().write(true).open(&part).and_then(|f| f.set_modified(at)).map_err(err)?;
                fs::rename(&part, &to).map_err(err)?;
                changed.push(rel.clone());
            }
            Ok(())
        })();
        // What was taken before a failure is indexed too.
        self.refresh(&changed)?;
        out
    }

    /// A vault file on the phone, for the images in notes.
    pub fn file(&self, rel: &str) -> Option<PathBuf> {
        inside(&self.vault.root, rel).filter(|p| p.is_file())
    }

    fn edited(&mut self, t: TaskArgs, lines: Vec<String>, did: &str) -> Result<Value, Value> {
        let label = format!("{did} “{}”", task_name(&t.line_text));
        let text = lines.last().cloned().unwrap_or_default();
        let line = self.act(label, What::Task { path: t.path, line: t.line, expected: t.line_text, lines })?;
        Ok(json!({ "line": line, "lineText": text, "undo": null }))
    }

    /// Answers one command, named and shaped as the desktop app's (src/api.ts).
    pub fn call(&mut self, cmd: &str, args: Value) -> Result<Value, Value> {
        match cmd {
            "files_list" => {
                #[derive(Deserialize)]
                struct A {
                    layer: Option<String>,
                }
                let a: A = take(args)?;
                give(self.index.list(a.layer.as_deref()).map_err(io)?)
            }
            // What Search shows before anything is typed: the notes `opened` here that are still here,
            // in that order, and the others changed last.
            "files_recent" => {
                #[derive(Deserialize)]
                struct A {
                    opened: Vec<String>,
                    changed: usize,
                }
                let a: A = take(args)?;
                let mut opened = Vec::new();
                for p in &a.opened {
                    opened.extend(self.index.summary(p).map_err(io)?);
                }
                let mut changed = self.index.recent(a.changed + opened.len()).map_err(io)?;
                changed.retain(|f| !a.opened.contains(&f.path));
                changed.truncate(a.changed);
                Ok(json!({ "opened": opened, "changed": changed }))
            }
            "bookmarks" => {
                #[derive(Serialize)]
                struct B {
                    #[serde(flatten)]
                    bookmark: lists::Bookmark,
                    /// It's a source, which stayed on the computer.
                    away: bool,
                }
                let all = self.index.bookmarks(&self.bookmarked()).map_err(io)?;
                give(
                    all.into_iter()
                        .map(|b| B { away: b.path.is_none() && self.elsewhere(&b.target).is_some(), bookmark: b })
                        .collect::<Vec<_>>(),
                )
            }
            // By the note's `path`, or for one that's gone, its `target` as the list has it. Answers both
            // of what puts it back.
            "bookmark_set" => {
                #[derive(Deserialize)]
                struct A {
                    path: Option<String>,
                    target: Option<String>,
                    on: bool,
                    before: Option<String>,
                }
                let a: A = take(args)?;
                let text = self.bookmarked();
                let target = match (a.target, a.path) {
                    (Some(t), _) => t,
                    (None, Some(p)) => self.index.bookmark_target(&text, &p).map_err(io)?,
                    _ => return Err(io("Which note?")),
                };
                let all = lists::parse_bookmarks(&text);
                let next = all.iter().position(|t| links::key(t) == links::key(&target)).and_then(|i| all.get(i + 1));
                let name = target.rsplit('/').next().unwrap_or(&target);
                let did = if a.on { "Bookmarked" } else { "Removed the bookmark for" };
                self.act(format!("{did} “{name}”"), What::Bookmark { target: target.clone(), on: a.on, before: a.before })?;
                Ok(json!({ "target": target, "before": next }))
            }
            "doc_read" => self.doc_read(take::<PathArg>(args)?.path),
            "links_resolve" => {
                #[derive(Deserialize)]
                struct A {
                    targets: Vec<String>,
                }
                let a: A = take(args)?;
                let here = self.index.resolve(&a.targets).map_err(io)?;
                give(here.into_iter().zip(&a.targets).map(|(h, t)| h.or_else(|| self.elsewhere(t))).collect::<Vec<_>>())
            }
            "asset_find" => {
                #[derive(Deserialize)]
                struct A {
                    name: String,
                }
                give(self.assets.find(&take::<A>(args)?.name))
            }
            "search" => {
                #[derive(Deserialize)]
                struct A {
                    req: brainstead_core::search::SearchRequest,
                }
                give(self.index.search(&take::<A>(args)?.req).map_err(io)?)
            }
            "tasks_all" => give(self.index.all_tasks().map_err(io)?),
            "tasks_query" => {
                #[derive(Deserialize)]
                struct A {
                    query: brainstead_core::taskquery::TaskQuery,
                }
                give(self.index.tasks(&take::<A>(args)?.query).map_err(io)?)
            }
            "projects_list" => give(self.index.projects().map_err(io)?),
            // As the desktop's (src-tauri/src/gtd.rs). Which captures wait is in the desktop app's own
            // data, not the vault, so it sends them.
            "inbox_list" => {
                let today = chrono::Local::now().date_naive().to_string();
                let mut items = inbox::actions(&self.vault.root, &today);
                items.extend(self.captures());
                items.extend(inbox::items(&self.vault.root));
                give(items)
            }
            "dataview_pages" => {
                #[derive(Deserialize)]
                struct A {
                    since: u64,
                }
                self.dataview_pages(take::<A>(args)?.since)
            }
            "dataview_read" => {
                let p = take::<PathArg>(args)?.path;
                give(self.file(p.trim_start_matches('/')).and_then(|f| fs::read(f).ok()).map(|b| String::from_utf8_lossy(&b).into_owned()))
            }
            "task_toggle" => {
                #[derive(Deserialize)]
                struct A {
                    done: bool,
                    today: String,
                }
                let (t, a): (TaskArgs, A) = (take(args.clone())?, take(args)?);
                let new = in_quote(&t.line_text, |l| write::toggled(l, a.done, &a.today));
                self.edited(t, vec![new], if a.done { "Ticked" } else { "Unticked" })
            }
            "task_set_date" => {
                #[derive(Deserialize)]
                struct A {
                    kind: DateKind,
                    date: Option<String>,
                }
                let (t, a): (TaskArgs, A) = (take(args.clone())?, take(args)?);
                let new = write::with_date(&t.line_text, a.kind, a.date.as_deref()).map_err(write_error)?;
                let did = match (a.kind, a.date.is_some()) {
                    (DateKind::Scheduled, true) => "Deferred",
                    (_, true) => "Set the date of",
                    (_, false) => "Cleared a date of",
                };
                self.edited(t, vec![new], did)
            }
            "task_replace" => {
                #[derive(Deserialize)]
                struct A {
                    lines: Vec<String>,
                    label: String,
                }
                let (t, a): (TaskArgs, A) = (take(args.clone())?, take(args)?);
                self.edited(t, a.lines, &a.label)
            }
            "task_set_contexts" => {
                #[derive(Deserialize)]
                struct A {
                    contexts: Vec<String>,
                }
                let (t, a): (TaskArgs, A) = (take(args.clone())?, take(args)?);
                let new = write::with_contexts(&t.line_text, &a.contexts).map_err(write_error)?;
                self.edited(t, vec![new], "Set the context of")
            }
            "task_set_project" => {
                #[derive(Deserialize)]
                #[serde(rename_all = "camelCase")]
                struct A {
                    project_path: Option<String>,
                }
                let (t, a): (TaskArgs, A) = (take(args.clone())?, take(args)?);
                if a.project_path.as_deref().is_some_and(|p| !projects::is_project_path(p)) {
                    return Err(io("Not a project note."));
                }
                let mine = projects::project_links(&t.line_text, |targets| self.index.resolve(targets)).map_err(io)?;
                let stem = a.project_path.as_deref().map(|p| filename::stem(p).to_string());
                let new = write::with_project_link(&t.line_text, stem.as_deref(), |x| mine.iter().any(|l| l == &links::nfc(x)));
                self.edited(t, vec![new], if stem.is_some() { "Set the project of" } else { "Cleared the project of" })
            }
            // Undo of a delete: the desktop's keeps what was round the task (`replace_task`); the
            // phone's page does.
            "task_around" => {
                let t: TaskArgs = take(args)?;
                let abs = inside(&self.vault.root, &t.path).ok_or_else(|| io("Not a path in the vault."))?;
                let (lines, _, _) = write::split_lines(&fs::read_to_string(abs).map_err(io)?);
                let i = write::find_line(&lines, t.line, &t.line_text).ok_or_else(|| io("This task changed. Try again."))?;
                give(Around { before: i.checked_sub(1).map(|p| lines[p].clone()), after: lines.get(i + 1).cloned() })
            }
            "task_put_back" => {
                #[derive(Deserialize)]
                struct A {
                    around: Around,
                }
                let (t, a): (TaskArgs, A) = (take(args.clone())?, take(args)?);
                let label = format!("Put “{}” back", task_name(&t.line_text));
                self.act(label, What::PutBack { path: t.path, line: t.line, text: t.line_text, around: a.around })?;
                Ok(Value::Null)
            }
            "task_set_effort" => {
                #[derive(Deserialize)]
                struct A {
                    effort: Option<String>,
                }
                let (t, a): (TaskArgs, A) = (take(args.clone())?, take(args)?);
                let effort = a.effort.filter(|e| !e.trim().is_empty());
                let new = write::with_effort(&t.line_text, effort.as_deref()).map_err(write_error)?;
                self.edited(t, vec![new], if effort.is_some() { "Set the effort of" } else { "Cleared the effort of" })
            }
            "project_set" => {
                #[derive(Deserialize)]
                struct A {
                    path: String,
                    key: String,
                    value: Option<String>,
                }
                let a: A = take(args)?;
                let value = a.value.map(|v| v.trim().to_string()).filter(|v| !v.is_empty());
                let ok = match a.key.as_str() {
                    "status" => value.as_deref().is_some_and(|v| projects::parse_status(v) == Some(v)),
                    k => k == "area" || k == "outcome",
                };
                if !ok || !projects::is_project_path(&a.path) {
                    return Err(io("Projects here have a status, area and outcome."));
                }
                let was = actions::property(&self.vault.root.join(&a.path), &a.key).map_err(write_error)?;
                let label = format!("Changed the {} of “{}”", a.key, projects::project_name(&a.path));
                self.act(label, What::Property { path: a.path, key: a.key, was, value })?;
                Ok(Value::Null)
            }
            "project_rename" => {
                #[derive(Deserialize)]
                struct A {
                    path: String,
                    to: String,
                }
                let a: A = take(args)?;
                if !projects::is_project_path(&a.path) || !projects::is_project_path(&a.to) {
                    return Err(io("Not a project note."));
                }
                let plan = actions::rename_plan(&self.vault.root, &self.index, &a.path, &a.to).map_err(write_error)?;
                let mut also: Vec<String> = plan.changes.into_iter().map(|c| c.path).filter(|p| *p != a.path).collect();
                also.dedup();
                let label = format!("Renamed “{}” to “{}”", projects::project_name(&a.path), projects::project_name(&a.to));
                self.act(label, What::Rename { from: a.path, to: a.to, also })?;
                Ok(Value::Null)
            }
            "project_trash" | "project_restore" => {
                let path = take::<PathArg>(args)?.path;
                if !projects::is_project_path(&path) {
                    return Err(io("Not a project note."));
                }
                let name = projects::project_name(&path);
                if cmd == "project_trash" {
                    self.act(format!("Moved “{name}” to the Trash"), What::Trash { path })?;
                } else {
                    self.act(format!("Put “{name}” back"), What::Restore { path })?;
                }
                Ok(Value::Null)
            }
            "project_add_task" => {
                #[derive(Deserialize)]
                struct A {
                    path: String,
                    text: String,
                    heading: String,
                }
                let a: A = take(args)?;
                let words = a.text.split_whitespace().collect::<Vec<_>>().join(" ");
                if words.is_empty() || !projects::is_project_path(&a.path) {
                    return Err(io("Nothing to add."));
                }
                let line_text = format!("- [ ] {words}");
                let to = Landing { path: a.path, heading: Some(a.heading), line: line_text.clone() };
                let line = self.act(format!("Added “{}”", task_name(&line_text)), What::Add { to })?;
                Ok(json!({ "line": line, "lineText": line_text, "undo": null }))
            }
            "initiative_action_set" => {
                #[derive(Deserialize)]
                struct A {
                    change: ActionEdit,
                }
                let (t, a): (TaskArgs, A) = (take(args.clone())?, take(args)?);
                let becomes = action_line(&t.path, &t.line_text, &a.change)?;
                let label = format!("Changed “{}”", task_name(&t.line_text));
                let line = self.act(label, What::Line { path: t.path, line: t.line, expected: t.line_text, becomes: becomes.clone() })?;
                Ok(json!({ "line": line, "lineText": becomes, "undo": null }))
            }
            "inbox_rewrite" => {
                #[derive(Deserialize)]
                struct A {
                    line: usize,
                    expected: String,
                    text: String,
                }
                let a: A = take(args)?;
                let label = format!("Changed “{}”", task_name(a.text.trim().lines().next().unwrap_or_default()));
                let line = self.act(label, What::Rewrite { line: a.line, expected: a.expected, text: a.text })?;
                let pad = fs::read_to_string(self.vault.root.join(inbox::SCRATCHPAD)).map_err(io)?;
                let block = inbox::thoughts(&pad).into_iter().find(|t| t.line == line).and_then(|t| t.block);
                Ok(json!({ "line": line, "block": block }))
            }
            "inbox_keep" | "inbox_trash" => {
                #[derive(Deserialize)]
                struct A {
                    path: String,
                    #[serde(default)]
                    back: bool,
                }
                let a: A = take(args)?;
                let name = a.path.rsplit('/').next().unwrap_or(&a.path).trim_end_matches(".md").to_string();
                let (did, what) = match (cmd, a.back) {
                    ("inbox_keep", back) => (if back { "Back in the Inbox" } else { "Kept in Sources" }, What::Keep { path: a.path, back }),
                    (_, false) => ("Moved to the Trash", What::Trash { path: a.path }),
                    (_, true) => ("Back from the Trash", What::Restore { path: a.path }),
                };
                self.act(format!("{did}: “{name}”"), what)?;
                Ok(Value::Null)
            }
            "inbox_clarify" => {
                #[derive(Deserialize)]
                struct A {
                    from: Waiting,
                    /// What an action's line says once it's clarified.
                    change: Option<ActionEdit>,
                    to: Option<Landing>,
                    project: Option<NewProject>,
                    label: String,
                }
                let mut a: A = take(args)?;
                let words = match a.from.kind {
                    // Under its heading.
                    Kind::Thought => a.from.expected.lines().skip(1).find(|l| !l.trim().is_empty()).unwrap_or_default(),
                    Kind::Task | Kind::Action => a.from.expected.as_str(),
                    Kind::Capture => a.from.path.rsplit('/').next().unwrap_or_default().trim_end_matches(".md"),
                };
                let label = format!("{}: “{}”", a.label, task_name(words));
                if let Some(c) = &a.change {
                    a.from.becomes = Some(action_line(&a.from.path, &a.from.expected, c)?);
                }
                let line = self.act(label, What::Clarify { from: a.from.clone(), to: a.to.clone(), project: a.project.clone() })?;
                let project = match &a.project {
                    None => None,
                    Some(p) => {
                        let bytes = fs::read(self.vault.root.join(p.path())).map_err(io)?;
                        Some(MadeProject { path: p.path(), version: write::version(&bytes) })
                    }
                };
                // Undone, a new project goes with the task in it.
                let made = a.to.filter(|_| project.is_none()).map(|t| Made { path: t.path, line, line_text: t.line });
                Ok(json!({ "from": a.from, "made": made, "project": project }))
            }
            // Filed as reference: in the note at `path`, or a new one called `title`.
            "inbox_file" => {
                #[derive(Deserialize)]
                struct A {
                    from: Waiting,
                    path: Option<String>,
                    title: Option<String>,
                    text: String,
                }
                let a: A = take(args)?;
                let text = a.text.trim().to_string();
                let to = match a.path {
                    Some(path) => Filed { path, text, new: false },
                    None => {
                        // As the desktop names it (newReferenceNote, src/inboxActions.ts).
                        let name = a.title.unwrap_or_default().replace(['/', '\\', ':', '*', '?', '"', '<', '>', '|'], "");
                        let name = name.trim().trim_start_matches('.');
                        if name.is_empty() {
                            return Err(write_error(WriteError::Invalid("Give the new note a name.".into())));
                        }
                        Filed { path: format!("{name}.md"), text, new: true }
                    }
                };
                let label = format!("Filed as reference: “{}”", task_name(to.text.lines().next().unwrap_or_default()));
                self.act(label, What::File { from: a.from.clone(), to: to.clone() })?;
                Ok(json!({ "from": a.from, "filed": to }))
            }
            "inbox_unclarify" => {
                #[derive(Deserialize)]
                struct A {
                    from: Waiting,
                    made: Option<Made>,
                    project: Option<MadeProject>,
                    filed: Option<Filed>,
                    text: String,
                    stamp: String,
                }
                let a: A = take(args)?;
                let label = format!("Back in the Inbox: “{}”", task_name(a.text.lines().next().unwrap_or_default()));
                self.act(
                    label,
                    What::Unclarify { from: a.from, made: a.made, project: a.project, filed: a.filed, text: a.text, stamp: a.stamp },
                )?;
                Ok(Value::Null)
            }
            "capture" => {
                #[derive(Deserialize)]
                struct A {
                    kind: Captured,
                    text: String,
                    stamp: String,
                }
                let a: A = take(args)?;
                let first = a.text.trim().lines().next().unwrap_or_default();
                let label = format!("Captured “{}”", task_name(first));
                self.act(label, What::Capture { what: a.kind, text: a.text, stamp: a.stamp })?;
                Ok(json!("Added to the Inbox"))
            }
            _ => Err(io(format!("The phone can't do this yet ({cmd})."))),
        }
    }

    fn doc_read(&self, path: String) -> Result<Value, Value> {
        let Some(abs) = self.file(&path) else {
            return Err(io(if self.state.captures.iter().any(|c| c.path == path) {
                "This file is only on your computer. Open it there.".into()
            } else if self.elsewhere(&path).is_some() {
                "This is on your computer. Emails, chats and other sources stay there, unless Include sources is on in its Settings › Mobile sync.".into()
            } else {
                format!("{path} isn't on the phone.")
            }));
        };
        // Without the line each link is on (read::fill_context): the phone doesn't show it, and it takes
        // reading every note that links here.
        let meta = self.index.doc_meta(&path).map_err(io)?.ok_or_else(|| io(format!("{path} isn't in the index.")))?;
        // Anything that isn't text (a PDF) is only named.
        let text = matches!(
            path.rsplit('.').next().map(str::to_ascii_lowercase).as_deref(),
            Some("md" | "txt" | "html" | "htm" | "json" | "csv" | "yaml" | "yml" | "xml" | "eml" | "vtt" | "srt")
        );
        let bytes = if text { fs::read(&abs).map_err(io)? } else { Vec::new() };
        // The pages never need the real folder: images are asked for by their path in the vault.
        Ok(json!({
            "meta": meta,
            "content": String::from_utf8_lossy(&bytes),
            "root": "vault",
            "version": write::version(&bytes),
        }))
    }

    fn dataview_pages(&self, since: u64) -> Result<Value, Value> {
        let files: Vec<_> =
            self.index.list(None).map_err(io)?.into_iter().filter(|f| f.path.to_ascii_lowercase().ends_with(".md")).collect();
        let mut changed = Vec::new();
        if since != self.gen {
            for f in &files {
                let Ok(src) = fs::read_to_string(self.vault.root.join(&f.path)) else { continue };
                let mut p = parse_page(&f.path, &f.title, &src, f.size, f.mtime, f.mtime);
                self.resolve(&mut p).map_err(io)?;
                changed.push(p);
            }
        }
        Ok(json!({ "gen": self.gen, "all": files.iter().map(|f| &f.path).collect::<Vec<_>>(), "changed": changed }))
    }

    /// Where the page's links go, as the desktop's Dataview fills them in (src-tauri/src/dataview.rs).
    fn resolve(&self, p: &mut DvPage) -> Result<(), String> {
        let own = p.path.clone();
        let fix = |l: &mut DvLink| -> Result<(), String> {
            l.path = if l.target.is_empty() {
                Some(own.clone())
            } else {
                self.index.resolve(std::slice::from_ref(&l.target))?.into_iter().next().flatten()
            };
            Ok(())
        };
        p.links.iter_mut().try_for_each(fix)?;
        p.lists.iter_mut().flat_map(|i| i.links.iter_mut()).try_for_each(fix)
    }
}
