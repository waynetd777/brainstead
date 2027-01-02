// Copyright © 2026 Wayne Davies. Free software under the GNU General Public License, version 3 or later.
// See LICENSE for the full text.
// SPDX-License-Identifier: GPL-3.0-or-later

//! What the phone sends the desktop: actions, never edited files. Each has an id, so one that
//! arrives twice is done once, and one whose task has changed on the desktop is reported rather
//! than guessed at.

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

use brainstead_core::inbox::{self, SCRATCHPAD, TODO_LIST, TODO_TASKS};
use brainstead_core::index::Index;
use brainstead_core::lists::{self, BOOKMARKS};
use brainstead_core::rename::{self, RenamePlan};
use brainstead_core::vault::Vault;
use brainstead_core::write::{self, Around, FileChange, WriteError};
use brainstead_core::{frontmatter, projects, trash};
use serde::{Deserialize, Serialize};

use crate::files::inside;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Captured {
    Task,
    Thought,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum What {
    /// Any change to a task: its line as the phone showed it, and the lines that take its place
    /// (none for one deleted, two for a repeating task's next time beside the done one).
    Task {
        path: String,
        line: usize,
        expected: String,
        lines: Vec<String>,
    },
    /// An Inbox item clarified: the task it becomes is made and the item taken out, both or neither.
    Clarify {
        from: Waiting,
        /// None when it's done or deleted.
        to: Option<Landing>,
        /// A project made from it first; a task then goes there.
        project: Option<NewProject>,
    },
    /// An Inbox item filed as reference and taken out, both or neither.
    File {
        from: Waiting,
        to: Filed,
    },
    /// A task added to a note.
    Add {
        to: Landing,
    },
    /// A clarified item put back: the task goes and the item is back in the Inbox.
    Unclarify {
        from: Waiting,
        made: Option<Made>,
        project: Option<MadeProject>,
        /// None too from a phone that couldn't file yet.
        #[serde(default)]
        filed: Option<Filed>,
        text: String,
        stamp: String,
    },
    /// A project's status, area or outcome: `was` is what the phone showed.
    Property {
        path: String,
        key: String,
        was: Option<String>,
        value: Option<String>,
    },
    /// A note renamed, and the links to it. `also`: the notes that link it, as the phone has them.
    Rename {
        from: String,
        to: String,
        also: Vec<String>,
    },
    Trash {
        path: String,
    },
    /// A capture kept in Sources and out of the Inbox; `back` undoes that.
    Keep {
        path: String,
        back: bool,
    },
    /// A deleted task, back between the lines it was between.
    PutBack {
        path: String,
        line: usize,
        text: String,
        around: Around,
    },
    /// Back from the Trash, where it was.
    Restore {
        path: String,
    },
    /// A thought's words changed.
    Rewrite {
        line: usize,
        expected: String,
        text: String,
    },
    /// A line that isn't a task changed: an initiative's action.
    Line {
        path: String,
        line: usize,
        expected: String,
        becomes: String,
    },
    Capture {
        what: Captured,
        text: String,
        stamp: String,
    },
    /// A note bookmarked, or not any more. `before`: the bookmark it goes in front of, when one taken
    /// away is put back. Only its own line changes, so the computer's other changes to the list stay.
    Bookmark {
        target: String,
        on: bool,
        before: Option<String>,
    },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Kind {
    Thought,
    Task,
    Action,
    /// A file in `sources/`: whether it's still in the Inbox is the computer's to say, not the vault's.
    Capture,
}

/// An item in the Inbox, as the phone showed it: a thought's whole block, a task's line, or an
/// initiative's action's.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Waiting {
    pub kind: Kind,
    pub path: String,
    pub line: usize,
    pub expected: String,
    /// An action stays on its initiative, marked with what became of it.
    pub becomes: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct NewProject {
    pub name: String,
    pub area: Option<String>,
    pub outcome: Option<String>,
}

impl NewProject {
    pub fn path(&self) -> String {
        format!("Project. {}.md", self.name.trim())
    }
}

/// A project that was made, and its version then: undone only while it's unchanged.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct MadeProject {
    pub path: String,
    pub version: String,
}

/// Where the task it becomes goes: a note's section, or the To Do list's Other with no heading.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Landing {
    pub path: String,
    pub heading: Option<String>,
    pub line: String,
}

/// Where an item is filed: at the end of a note as a bullet, or as a new note of its own.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Filed {
    pub path: String,
    pub text: String,
    pub new: bool,
}

/// The task that was made.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Made {
    pub path: String,
    pub line: usize,
    pub line_text: String,
}

fn inbox_file(what: Captured) -> &'static str {
    match what {
        Captured::Task => TODO_LIST,
        Captured::Thought => SCRATCHPAD,
    }
}

fn put(root: &Path, what: Captured, text: &str, stamp: &str) -> Result<(), WriteError> {
    let abs = root.join(inbox_file(what));
    match what {
        Captured::Task => write::capture_task(&abs, text).map(|_| ()),
        Captured::Thought => write::capture_thought(&abs, text, stamp).map(|_| ()),
    }
}

/// Adds the task, returning its line and how to take it back.
fn land(root: &Path, to: &Landing) -> Result<(usize, FileChange), WriteError> {
    let abs = note(root, &to.path)?;
    match to.heading.as_deref() {
        Some(TODO_TASKS) if to.path == TODO_LIST => write::add_task_under_todo(&abs, TODO_TASKS, &to.line),
        Some(h) => write::add_task_under(&abs, h, &to.line),
        None => {
            let before = std::fs::read_to_string(&abs).ok();
            let item = write::capture_task(&abs, to.line.trim_start_matches("- [ ] "))?;
            let after = std::fs::read_to_string(&abs).map_err(|e| WriteError::Io(e.to_string()))?;
            let line = after.lines().position(|l| l == item).unwrap_or(0);
            Ok((line, FileChange { path: abs, before, version: write::version(after.as_bytes()) }))
        }
    }
}

/// Takes the item out of the Inbox.
fn settle(root: &Path, from: &Waiting) -> Result<(), WriteError> {
    let abs = note(root, &from.path)?;
    match from.kind {
        Kind::Thought => inbox::remove_block(&abs, from.line, &from.expected).map(|_| ()),
        Kind::Task => write::replace_task(&abs, from.line, &from.expected, &[]).map(|_| ()),
        Kind::Action => {
            let becomes = from.becomes.clone().ok_or_else(|| WriteError::Invalid("Nothing to change.".into()))?;
            write::edit_line(&abs, from.line, &from.expected, |_| becomes).map(|_| ())
        }
        Kind::Capture => Ok(()),
    }
}

fn clarify(root: &Path, from: &Waiting, to: Option<&Landing>) -> Result<usize, WriteError> {
    let Some(to) = to else { return settle(root, from).map(|()| 0) };
    if from.kind == Kind::Task {
        let (abs, line) = (note(root, &from.path)?, from.line);
        return match to.heading.as_deref() {
            None => write::replace_task(&abs, line, &from.expected, std::slice::from_ref(&to.line)).map(|(i, _)| i),
            Some(h) if to.path == TODO_LIST => write::move_task_under_todo(&abs, line, &from.expected, h, &to.line).map(|(i, _)| i),
            Some(h) => write::move_task(&abs, line, &from.expected, &note(root, &to.path)?, h, &to.line).map(|(i, _)| i),
        };
    }
    let (line, made) = land(root, to)?;
    if let Err(e) = settle(root, from) {
        write::restore_files(&[made])?;
        return Err(e);
    }
    Ok(line)
}

/// Makes the project, then clarifies into it; the project goes again if that fails.
fn into_project(root: &Path, from: &Waiting, to: Option<&Landing>, p: &NewProject) -> Result<usize, WriteError> {
    let (rel, made) = projects::create_project(root, &p.name, "active", p.area.as_deref(), p.outcome.as_deref())?;
    let to = to.map(|t| Landing { path: rel.clone(), ..t.clone() });
    let done = if rel == p.path() { clarify(root, from, to.as_ref()) } else { Err(WriteError::Invalid("That name can't be used.".into())) };
    if done.is_err() {
        write::restore_files(&[made])?;
    }
    done
}

fn file(root: &Path, from: &Waiting, to: &Filed) -> Result<(), WriteError> {
    let abs = note(root, &to.path)?;
    let made = if to.new {
        let version = write::create_file(&abs, &new_note(to))?;
        FileChange { path: abs, before: None, version }
    } else {
        inbox::file_in(&abs, &to.text)?
    };
    if let Err(e) = settle(root, from) {
        write::restore_files(&[made])?;
        return Err(e);
    }
    Ok(())
}

fn new_note(to: &Filed) -> String {
    format!("{}\n", to.text)
}

/// Takes it out of where it was filed: a note made for it goes, unless it's been added to.
fn unfile(root: &Path, f: &Filed) -> Result<(), WriteError> {
    let abs = note(root, &f.path)?;
    if f.new {
        let version = write::version(new_note(f).as_bytes());
        return write::restore_files(&[FileChange { path: abs, before: None, version }]);
    }
    inbox::unfile(&abs, &f.text).map(|_| ())
}

fn unclarify(
    root: &Path,
    from: &Waiting,
    made: Option<&Made>,
    project: Option<&MadeProject>,
    filed: Option<&Filed>,
    text: &str,
    stamp: &str,
) -> Result<(), WriteError> {
    if let Some(f) = filed {
        unfile(root, f)?;
    }
    if let Some(p) = project {
        write::restore_files(&[FileChange { path: note(root, &p.path)?, before: None, version: p.version.clone() }])?;
    }
    if let Some(m) = made {
        write::replace_task(&note(root, &m.path)?, m.line, &m.line_text, &[])?;
    }
    match from.kind {
        Kind::Thought => put(root, Captured::Thought, text, stamp),
        Kind::Task => put(root, Captured::Task, text, stamp),
        Kind::Action => {
            let now = from.becomes.as_deref().unwrap_or_default();
            write::edit_line(&note(root, &from.path)?, from.line, now, |_| from.expected.clone()).map(|_| ())
        }
        Kind::Capture => Ok(()),
    }
}

/// A note's property as it's written now.
pub fn property(abs: &Path, key: &str) -> Result<Option<String>, WriteError> {
    let text = std::fs::read_to_string(abs).map_err(|e| match e.kind() {
        std::io::ErrorKind::NotFound => WriteError::NotFound("The project's note isn't there any more.".into()),
        _ => WriteError::Io(e.to_string()),
    })?;
    Ok(frontmatter::string(&frontmatter::split(&text).data, key))
}

/// What renaming it would change, by this vault's index.
pub fn rename_plan(root: &Path, index: &Index, from: &str, to: &str) -> Result<RenamePlan, WriteError> {
    let linkers = index.linkers(from).map_err(WriteError::Io)?;
    rename::plan(root, from, to, &linkers, &resolves(index, from))
}

fn resolves<'a>(index: &'a Index, path: &'a str) -> impl Fn(&str) -> bool + 'a {
    move |t| index.resolve(&[t.to_string()]).ok().and_then(|v| v.into_iter().next().flatten()).as_deref() == Some(path)
}

fn rename_note(root: &Path, index: &Index, from: &str, to: &str) -> Result<(), WriteError> {
    let plan = rename_plan(root, index, from, to)?;
    let linkers = index.linkers(from).map_err(WriteError::Io)?;
    rename::commit(root, &plan, &linkers, &resolves(index, from))
}

fn note(root: &Path, path: &str) -> Result<PathBuf, WriteError> {
    inside(root, path).ok_or_else(|| WriteError::Invalid("Not a path in the vault.".into()))
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Action {
    pub id: String,
    /// When it was done on the phone, in milliseconds.
    pub at: i64,
    /// What it did, as the lists of actions say it: "Ticked “Call Sam”".
    pub label: String,
    pub what: What,
}

impl What {
    /// The capture it takes out of the Inbox (true) or puts back. Not one moved to the Trash: it leaves
    /// as its file does.
    pub fn settles(&self) -> Option<(&str, bool)> {
        match self {
            What::Clarify { from, .. } | What::File { from, .. } if from.kind == Kind::Capture => Some((&from.path, true)),
            What::Unclarify { from, .. } if from.kind == Kind::Capture => Some((&from.path, false)),
            What::Keep { path, back } => Some((path, !back)),
            _ => None,
        }
    }
}

impl Action {
    /// The files it changes.
    pub fn paths(&self) -> Vec<String> {
        let mut out: Vec<String> = match &self.what {
            What::Task { path, .. } | What::Line { path, .. } => vec![path.clone()],
            What::Capture { what, .. } => vec![inbox_file(*what).into()],
            What::Rewrite { .. } => vec![SCRATCHPAD.into()],
            What::Property { path, .. } | What::Trash { path } | What::Restore { path } | What::PutBack { path, .. } => vec![path.clone()],
            What::Keep { .. } => vec![],
            What::Bookmark { .. } => vec![BOOKMARKS.into()],
            What::Rename { from, to, also } => [from, to].into_iter().chain(also).cloned().collect(),
            What::Add { to } => vec![to.path.clone()],
            What::Clarify { from, to, project } => {
                let new = project.as_ref().map(NewProject::path);
                let to = to.as_ref().filter(|_| new.is_none()).map(|t| t.path.clone());
                std::iter::once(from.path.clone()).chain(to).chain(new).collect()
            }
            What::File { from, to } => vec![from.path.clone(), to.path.clone()],
            What::Unclarify { from, made, project, filed, .. } => std::iter::once(from.path.clone())
                .chain(made.iter().map(|m| m.path.clone()))
                .chain(project.iter().map(|p| p.path.clone()))
                .chain(filed.iter().map(|f| f.path.clone()))
                .collect(),
        };
        out.dedup();
        out
    }

    /// Makes the change in the vault at `root`. Returns the line its task is at now (0 without one).
    /// `index` is the vault's, where there is one: a rename asks it for the links.
    pub fn apply(&self, root: &Path, index: Option<&Index>) -> Result<usize, WriteError> {
        match &self.what {
            What::Property { path, key, was, value } => {
                let abs = note(root, path)?;
                let now = property(&abs, key)?;
                if now != *was && now != *value {
                    return Err(WriteError::Stale(format!("The project's {key} was changed since it was shown.")));
                }
                write::set_property(&abs, key, value.as_deref()).map(|_| 0)
            }
            What::Rename { from, to, .. } => match index {
                Some(ix) => rename_note(root, ix, from, to),
                None => {
                    let mut ix = Index::open_in_memory().map_err(WriteError::Io)?;
                    ix.sync(&Vault::new(root.to_path_buf(), Vec::new())).map_err(WriteError::Io)?;
                    rename_note(root, &ix, from, to)
                }
            }
            .map(|()| 0),
            What::PutBack { path, line, text, around } => {
                write::restore_task(&note(root, path)?, *line, &[], text, Some(around)).map(|()| *line)
            }
            What::Keep { .. } => Ok(0),
            What::Bookmark { target, on, before } => {
                let abs = root.join(BOOKMARKS);
                let text = match std::fs::read_to_string(&abs) {
                    Ok(t) => Some(t),
                    Err(e) if e.kind() == std::io::ErrorKind::NotFound => None,
                    Err(e) => return Err(WriteError::Io(e.to_string())),
                };
                let was = text.as_deref().unwrap_or("");
                let now = lists::set_bookmark(was, target, *on, before.as_deref());
                match &text {
                    _ if now == was => Ok(0),
                    Some(t) => write::save_file(&abs, &now, &write::version(t.as_bytes())).map(|_| 0),
                    None => write::create_file(&abs, &now).map(|_| 0),
                }
            }
            What::Trash { path } => trash::move_to_trash(root, path, "note").map(|_| 0),
            What::Restore { path } => {
                let entry = trash::list(root).into_iter().find(|e| e.original_rel == *path);
                let entry = entry.ok_or_else(|| WriteError::NotFound("It isn't in the Trash any more.".into()))?;
                trash::restore(root, &entry.id, None).map(|_| 0)
            }
            What::Task { path, line, expected, lines } => write::replace_task(&note(root, path)?, *line, expected, lines).map(|(i, _)| i),
            What::Capture { what, text, stamp } => put(root, *what, text, stamp).map(|()| 0),
            What::Add { to } => land(root, to).map(|(i, _)| i),
            What::Clarify { from, to, project: None } => clarify(root, from, to.as_ref()),
            What::Clarify { from, to, project: Some(p) } => into_project(root, from, to.as_ref(), p),
            What::File { from, to } => file(root, from, to).map(|()| 0),
            What::Unclarify { from, made, project, filed, text, stamp } => {
                unclarify(root, from, made.as_ref(), project.as_ref(), filed.as_ref(), text, stamp).map(|()| 0)
            }
            What::Rewrite { line, expected, text } => inbox::rewrite_block(&root.join(SCRATCHPAD), *line, expected, text).map(|(i, ..)| i),
            What::Line { path, line, expected, becomes } => {
                write::edit_line(&note(root, path)?, *line, expected, |_| becomes.clone()).map(|(i, _)| i)
            }
        }
    }
}

/// What became of an action on the desktop.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Received {
    pub at: i64,
    pub label: String,
    /// Why it wasn't done, when it wasn't.
    pub problem: Option<String>,
}

/// The desktop's record of what it has been sent, by action id.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(transparent)]
pub struct Ledger(pub BTreeMap<String, Received>);

impl Ledger {
    /// Does the action once: the same id again gets the first answer. An error that may pass (the
    /// disk is full) is returned instead of recorded, so the phone keeps the action and tries again.
    pub fn receive(&mut self, desktop: &Path, a: &Action, now: i64) -> Result<Received, String> {
        if let Some(r) = self.0.get(&a.id) {
            return Ok(r.clone());
        }
        let problem = match a.apply(desktop, None) {
            Ok(_) => None,
            Err(WriteError::Io(m)) => return Err(m),
            Err(WriteError::Stale(_)) => Some("It was changed on the desktop first, so this was left as the desktop has it.".to_string()),
            Err(e) => Some(e.to_string()),
        };
        let r = Received { at: now, label: a.label.clone(), problem };
        self.0.insert(a.id.clone(), r.clone());
        Ok(r)
    }
}
