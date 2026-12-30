// Copyright © 2026 Wayne Davies. Free software under the GNU General Public License, version 3 or later.
// See LICENSE for the full text.
// SPDX-License-Identifier: GPL-3.0-or-later

//! The mobile browser prototype's back end (docs/development.md, The mobile prototype): two copies
//! of a vault, one standing in for the phone and one for the desktop, and the sync between them.
//! `Lab::call` answers the same command names as the desktop app's Tauri commands, so the pages use
//! `src/api.ts` as it is; `lab_*` are the panel's own. The original vault is only read, to copy it.

pub mod actions;
pub mod copies;

use std::fs;
use std::path::{Path, PathBuf};

use brainstead_core::assets::Assets;
use brainstead_core::dataview::{parse_page, DvLink, DvPage};
use brainstead_core::index::Index;
use brainstead_core::initiatives::{self, ActionEdit};
use brainstead_core::tasks::{in_quote, parse_line};
use brainstead_core::vault::Vault;
use brainstead_core::write::{self, Around, DateKind, WriteError};
use brainstead_core::{filename, inbox, links, projects, read};
use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use actions::{Action, Captured, Kind, Landing, Ledger, Made, MadeProject, NewProject, Waiting, What};
use copies::inside;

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

/// An action the desktop didn't do, kept on the phone until it's dismissed.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Problem {
    id: String,
    label: String,
    message: String,
    at: i64,
}

/// Everything but the notes themselves, kept so a restart carries on where it was.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
struct State {
    source: PathBuf,
    sources: bool,
    made_at: i64,
    skipped: Vec<String>,
    next: u64,
    offline: bool,
    last_sync: Option<i64>,
    /// The phone's: done there, not yet sent.
    queue: Vec<Action>,
    problems: Vec<Problem>,
    /// The desktop's.
    ledger: Ledger,
}

pub struct Lab {
    opts: Options,
    state: State,
    phone: Vault,
    index: Index,
    assets: Assets,
    /// Goes up with every change on the phone (Dataview's page generation).
    gen: u64,
}

fn now() -> i64 {
    chrono::Utc::now().timestamp_millis()
}

fn io(message: impl ToString) -> Value {
    json!({ "code": "io", "message": message.to_string() })
}

fn action_line(path: &str, line: &str, change: &ActionEdit) -> Result<String, Value> {
    if !initiatives::is_initiative(path) {
        return Err(io("Not an initiative."));
    }
    initiatives::with_action_line(line, change).map_err(io)
}

fn write_error(e: WriteError) -> Value {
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

fn take<T: DeserializeOwned>(args: Value) -> Result<T, Value> {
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
        let phone = Vault::new(opts.data.join("phone"), Vec::new());
        let mut index = Index::open_in_memory()?;
        index.sync(&phone)?;
        let assets = Assets::scan(&phone.root, &[]);
        Ok(Lab { opts, state, phone, index, assets, gen: 1 })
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
        let state = State {
            source: opts.source.clone(),
            sources: opts.sources,
            made_at: now(),
            last_sync: Some(now()),
            skipped,
            ..State::default()
        };
        let file = opts.data.join("state.json");
        if file.exists() {
            fs::remove_file(&file).map_err(err)?;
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

    /// The index and the image list, after these files changed on the phone.
    fn refresh(&mut self, rels: &[String]) -> Result<(), String> {
        if rels.is_empty() {
            return Ok(());
        }
        let paths: Vec<PathBuf> = rels.iter().map(|r| self.phone.root.join(r)).collect();
        self.index.refresh(&self.phone, &paths)?;
        if rels.iter().any(|r| !brainstead_core::vault::is_note_ext(r)) {
            self.assets = Assets::scan(&self.phone.root, &[]);
        }
        self.gen += 1;
        Ok(())
    }

    /// Does an action on the phone and queues it for the desktop, sending it at once when online.
    /// Returns the line it left the task at.
    fn act(&mut self, label: String, what: What) -> Result<usize, Value> {
        self.state.next += 1;
        let a = Action { id: format!("{}-{}", self.state.made_at, self.state.next), at: now(), label, what };
        let line = a.apply(&self.phone.root, Some(&self.index)).map_err(write_error)?;
        let paths = a.paths();
        self.state.queue.push(a);
        self.keep().map_err(io)?;
        self.refresh(&paths).map_err(io)?;
        if !self.state.offline {
            self.send().map_err(io)?;
            // Only its own files: the desktop's other changes arrive with a full sync.
            let changed = copies::pull(&self.desktop(), &self.phone.root, Some(&paths)).map_err(io)?;
            self.refresh(&changed).map_err(io)?;
        }
        Ok(line)
    }

    /// Sends what's queued, in order. An action leaves the queue once the desktop has answered it.
    fn send(&mut self) -> Result<(), String> {
        let desktop = self.desktop();
        while let Some(a) = self.state.queue.first().cloned() {
            let r = self.state.ledger.receive(&desktop, &a, now())?;
            if let Some(message) = r.problem {
                self.state.problems.push(Problem { id: a.id, label: a.label, message, at: now() });
            }
            self.state.queue.remove(0);
            self.keep()?;
        }
        Ok(())
    }

    /// A whole sync: what's queued goes, then the phone takes every change on the desktop.
    fn sync(&mut self) -> Result<(), Value> {
        if self.state.offline {
            return Err(json!({ "code": "offline", "message": "The phone is offline. Its changes go across at the next sync." }));
        }
        self.send().map_err(io)?;
        let changed = copies::pull(&self.desktop(), &self.phone.root, None).map_err(io)?;
        self.refresh(&changed).map_err(io)?;
        self.state.last_sync = Some(now());
        self.keep().map_err(io)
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
        for a in self.state.queue.iter().rev() {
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
            "lastSync": self.state.last_sync,
            "queue": self.state.queue.iter().map(|a| json!({ "id": a.id, "at": a.at, "label": a.label })).collect::<Vec<_>>(),
            "problems": self.state.problems,
            "received": received,
        })
    }

    /// A vault file on the phone, for the images in notes.
    pub fn file(&self, rel: &str) -> Option<PathBuf> {
        inside(&self.phone.root, rel).filter(|p| p.is_file())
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
            "doc_read" => self.doc_read(take::<PathArg>(args)?.path),
            "links_resolve" => {
                #[derive(Deserialize)]
                struct A {
                    targets: Vec<String>,
                }
                give(self.index.resolve(&take::<A>(args)?.targets).map_err(io)?)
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
            // As the desktop's (src-tauri/src/gtd.rs), but for captures: which of those are clarified
            // is in the desktop app's own data, not the vault.
            "inbox_list" => {
                let today = chrono::Local::now().date_naive().to_string();
                let mut items = inbox::actions(&self.phone.root, &today);
                items.extend(inbox::items(&self.phone.root));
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
                let abs = inside(&self.phone.root, &t.path).ok_or_else(|| io("Not a path in the vault."))?;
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
                let was = actions::property(&self.phone.root.join(&a.path), &a.key).map_err(write_error)?;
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
                let plan = actions::rename_plan(&self.phone.root, &self.index, &a.path, &a.to).map_err(write_error)?;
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
                let pad = fs::read_to_string(self.phone.root.join(inbox::SCRATCHPAD)).map_err(io)?;
                let block = inbox::thoughts(&pad).into_iter().find(|t| t.line == line).and_then(|t| t.block);
                Ok(json!({ "line": line, "block": block }))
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
                };
                let label = format!("{}: “{}”", a.label, task_name(words));
                if let Some(c) = &a.change {
                    a.from.becomes = Some(action_line(&a.from.path, &a.from.expected, c)?);
                }
                let line = self.act(label, What::Clarify { from: a.from.clone(), to: a.to.clone(), project: a.project.clone() })?;
                let project = match &a.project {
                    None => None,
                    Some(p) => {
                        let bytes = fs::read(self.phone.root.join(p.path())).map_err(io)?;
                        Some(MadeProject { path: p.path(), version: write::version(&bytes) })
                    }
                };
                // Undone, a new project goes with the task in it.
                let made = a.to.filter(|_| project.is_none()).map(|t| Made { path: t.path, line, line_text: t.line });
                Ok(json!({ "from": a.from, "made": made, "project": project }))
            }
            "inbox_unclarify" => {
                #[derive(Deserialize)]
                struct A {
                    from: Waiting,
                    made: Option<Made>,
                    project: Option<MadeProject>,
                    text: String,
                    stamp: String,
                }
                let a: A = take(args)?;
                let label = format!("Back in the Inbox: “{}”", task_name(a.text.lines().next().unwrap_or_default()));
                self.act(label, What::Unclarify { from: a.from, made: a.made, project: a.project, text: a.text, stamp: a.stamp })?;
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
                self.state.problems.retain(|p| p.id != id);
                self.keep().map_err(io)?;
                Ok(self.status())
            }
            "lab_restart" => {
                let offline = self.state.offline;
                self.state = Self::fresh(&self.opts).map_err(io)?;
                self.state.offline = offline;
                self.keep().map_err(io)?;
                self.index.clear().map_err(io)?;
                self.index.sync(&self.phone).map_err(io)?;
                self.assets = Assets::scan(&self.phone.root, &[]);
                self.gen += 1;
                Ok(self.status())
            }
            _ => Err(io(format!("The mobile prototype can't do this yet ({cmd})."))),
        }
    }

    fn doc_read(&self, path: String) -> Result<Value, Value> {
        let abs = self.file(&path).ok_or_else(|| io(format!("{path} isn't on the phone.")))?;
        let mut meta = self.index.doc_meta(&path).map_err(io)?.ok_or_else(|| io(format!("{path} isn't in the index.")))?;
        read::fill_context(&self.phone.root, &mut meta.backlinks);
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
                let Ok(src) = fs::read_to_string(self.phone.root.join(&f.path)) else { continue };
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

#[derive(Deserialize)]
struct PathArg {
    path: String,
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
