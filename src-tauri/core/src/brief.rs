// Copyright © 2026 Wayne Davies. Free software under the GNU General Public License, version 3 or later.
// See LICENSE for the full text.
// SPDX-License-Identifier: GPL-3.0-or-later

//! The daily brief (D-20261118-04, D-20261118-14): one note a day, `Briefs/Brief YYYY-MM-DD.md`,
//! saying what came in and what's waiting. The code gathers and lays out everything it can know
//! for certain (the user's open actions, what they're waiting on, what can be archived); the model
//! writes only the Themes, from what arrived since the last brief. A brief says what changed since
//! the one before it, what's due soon and what to chase; the rest is counted, and listed once a
//! week. What each brief knew is kept as a [`Snapshot`] to compare the next with. Nothing here
//! writes: the app makes the note through Changes.

use std::path::Path;

use chrono::{Datelike, Duration, NaiveDate};
use serde::{Deserialize, Serialize};

use crate::initiatives::{self as ini, Initiative, Owner, Status};

pub const FOLDER: &str = "Briefs";
pub const WORKFLOW: &str = include_str!("../workflows/brief.md");
/// Most of a source the model is shown.
const EXCERPT_CHARS: usize = 1_500;
/// Most sources the model is shown, newest first.
const MOST_SOURCES: usize = 40;

/// The brief's note for `day`.
pub fn path(day: &str) -> String {
    format!("{FOLDER}/Brief {day}.md")
}

/// A source that came in since the last brief.
#[derive(Debug, Clone, PartialEq)]
pub struct Arrived {
    pub rel: String,
    /// Its text's start, for a note or text file; empty for a PDF or Office file.
    pub excerpt: String,
    /// Read by an ingest and taken out of the Inbox, but nothing cites it: nothing came of it.
    pub quiet: bool,
}

#[derive(Debug, Clone)]
pub struct Inputs {
    /// `YYYY-MM-DD`.
    pub today: String,
    /// The initiatives not done.
    pub initiatives: Vec<Initiative>,
    /// The ones done, for the actions that closed with them.
    pub finished: Vec<Initiative>,
    /// Newest first.
    pub arrived: Vec<Arrived>,
}

/// What a brief for `today` is made from: the initiatives, and the sources changed at or after
/// `since_ms` (epoch ms). `quiet` says whether a source was read and nothing came of it.
pub fn gather(root: &Path, today: &str, since_ms: i64, quiet: impl Fn(&str) -> bool) -> Inputs {
    let (finished, mut initiatives): (Vec<Initiative>, Vec<Initiative>) = ini::all(root).into_iter().partition(|i| i.status == "done");
    initiatives.sort_by_key(|i| (i.path == ini::UNFILED, i.name.to_lowercase()));
    let mut found: Vec<(i64, String)> = Vec::new();
    let mut stack = vec![root.join("sources")];
    while let Some(dir) = stack.pop() {
        let Ok(rd) = std::fs::read_dir(&dir) else { continue };
        for e in rd.flatten() {
            let name = e.file_name().to_string_lossy().into_owned();
            if name.starts_with('.') {
                continue;
            }
            let p = e.path();
            if p.is_dir() {
                stack.push(p);
                continue;
            }
            let ms = e
                .metadata()
                .and_then(|m| m.modified())
                .ok()
                .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                .map_or(0, |d| d.as_millis() as i64);
            if ms >= since_ms {
                if let Ok(rel) = p.strip_prefix(root) {
                    found.push((ms, rel.to_string_lossy().replace('\\', "/")));
                }
            }
        }
    }
    found.sort_by(|a, b| b.0.cmp(&a.0).then_with(|| a.1.cmp(&b.1)));
    let arrived = found
        .into_iter()
        .map(|(_, rel)| {
            let excerpt = if rel.ends_with(".md") || rel.ends_with(".txt") {
                let t = std::fs::read_to_string(root.join(&rel)).unwrap_or_default();
                let body = &t[crate::frontmatter::split(&t).body_start..];
                let cut: String = body.trim().chars().take(EXCERPT_CHARS).collect();
                cut
            } else {
                String::new()
            };
            let quiet = quiet(&rel);
            Arrived { rel, excerpt, quiet }
        })
        .collect();
    Inputs { today: today.to_string(), initiatives, finished, arrived }
}

/// A source's name as a link: without `.md`, with any other extension.
fn link(rel: &str) -> String {
    let name = rel.rsplit('/').next().unwrap_or(rel);
    name.strip_suffix(".md").unwrap_or(name).to_string()
}

/// What the model is asked: the Themes, from what arrived. None when nothing did (no call needed).
pub fn prompt(inputs: &Inputs) -> Option<String> {
    if inputs.arrived.is_empty() {
        return None;
    }
    let mut out = format!("{}\n\nToday is {}.\n\n# What came in\n\n", WORKFLOW.trim(), inputs.today);
    for a in inputs.arrived.iter().take(MOST_SOURCES) {
        out.push_str(&format!("## [[{}]]\n\n", link(&a.rel)));
        if a.excerpt.is_empty() {
            out.push_str("(A document: only its name is known here.)\n\n");
        } else {
            out.push_str(&format!("{}\n\n", a.excerpt));
        }
    }
    if inputs.arrived.len() > MOST_SOURCES {
        out.push_str(&format!("And {} more, left out here.\n\n", inputs.arrived.len() - MOST_SOURCES));
    }
    out.push_str("# The user's initiatives\n\n");
    for i in &inputs.initiatives {
        let open = i.actions.iter().filter(|a| a.status == Status::Open).count();
        out.push_str(&format!("- [[{}]]: {open} open action(s)", ini_link(i)));
        if !i.description.is_empty() {
            out.push_str(&format!(" — {}", i.description));
        }
        out.push('\n');
    }
    Some(out)
}

fn ini_link(i: &Initiative) -> String {
    link(&i.path)
}

/// One action as a line of the brief: its words, whose it is, its initiative and when.
fn action_line(i: &Initiative, a: &ini::Action, today: &str) -> String {
    let who = match (a.owner, a.person.as_deref()) {
        (Some(Owner::Delegated), Some(p)) => format!("{p}: "),
        _ => String::new(),
    };
    let mut when = Vec::new();
    match a.owner {
        Some(Owner::Delegated) => {
            if let Some(d) = &a.due {
                when.push(format!("due {d}"));
            } else if let Some(s) = &a.since {
                when.push(format!("since {s}"));
            }
            if ini::chase_from(a).is_some_and(|d| d.as_str() < today) {
                when.push("chase it".into());
            }
        }
        _ => {
            if let Some(d) = &a.due {
                when.push(if d.as_str() < today { format!("overdue, due {d}") } else { format!("due {d}") });
            }
        }
    }
    if a.task.is_none() {
        when.push("in the Inbox".into());
    }
    let when = if when.is_empty() { String::new() } else { format!(" · {}", when.join(", ")) };
    format!("- {who}{} — [[{}]]{when}", a.text, ini_link(i))
}

/// Sources read with nothing in them, as one line: how many, then the conversations or threads
/// they came from, most first, with how many days each (a chat is a source a day), the first few
/// named and the rest counted. None when there are none.
fn quiet_line(rels: &[&str]) -> Option<String> {
    if rels.is_empty() {
        return None;
    }
    let mut by: Vec<(String, usize)> = Vec::new();
    for rel in rels {
        let stem = crate::lint::stem(crate::lint::name_of(rel));
        let what = ["Slack. Chat. ", "Teams. Chat. ", "Email. Thread. ", "Email. ", "Teams. Transcript. "]
            .iter()
            .find_map(|p| stem.strip_prefix(p))
            .unwrap_or(stem);
        // The date the sync puts at a name's end goes: one conversation, several days.
        let what = what.rsplit_once(" - ").filter(|(_, d)| DAY_END.is_match(d)).map_or(what, |(w, _)| w).trim().to_string();
        match by.iter_mut().find(|(w, _)| *w == what) {
            Some((_, n)) => *n += 1,
            None => by.push((what, 1)),
        }
    }
    by.sort_by(|a, b| b.1.cmp(&a.1).then_with(|| a.0.to_lowercase().cmp(&b.0.to_lowercase())));
    const NAMED: usize = 5;
    let mut named: Vec<String> = by.iter().take(NAMED).map(|(w, n)| if *n > 1 { format!("{w} ({n})") } else { w.clone() }).collect();
    if by.len() > NAMED {
        named.push(format!("{} more", by.len() - NAMED));
    }
    let list = match named.len() {
        1 => named[0].clone(),
        n => format!("{} and {}", named[..n - 1].join(", "), named[n - 1]),
    };
    let n = rels.len();
    Some(format!(
        "- {n} source{} read with nothing in {} for your initiatives or the wiki: {list}. They're in Sources; nothing needs doing.",
        if n == 1 { "" } else { "s" },
        if n == 1 { "it" } else { "them" }
    ))
}

static DAY_END: std::sync::LazyLock<regex::Regex> = std::sync::LazyLock::new(|| regex::Regex::new(r"^\d{4}-\d{2}-\d{2}$").unwrap());

/// How many days ahead an action's due date puts it in the brief.
const SOON_DAYS: i64 = 7;

/// An open action a brief knew of.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Known {
    /// Its block id; empty for one read back from a brief's text.
    #[serde(default)]
    pub id: String,
    /// The initiative, as its link names it.
    pub initiative: String,
    pub text: String,
    /// Who it's delegated to; None for the user's own.
    #[serde(default)]
    pub person: Option<String>,
    #[serde(default)]
    pub due: Option<String>,
    /// It was already one to chase.
    #[serde(default)]
    pub chase: bool,
}

/// What a brief knew, for the next one to say only what changed.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Snapshot {
    /// The brief's day, `YYYY-MM-DD`.
    pub day: String,
    /// When it was made (epoch ms): the next covers the sources from then on.
    pub at_ms: i64,
    /// Written while the user was away, with only what couldn't wait: a catch-up looks past it.
    #[serde(default)]
    pub away: bool,
    /// It listed every open action.
    #[serde(default)]
    pub full: bool,
    pub actions: Vec<Known>,
    /// The initiatives it said could be archived.
    #[serde(default)]
    pub archive: Vec<String>,
}

type Row<'a> = (&'a Initiative, &'a ini::Action);

fn day_of(s: &str) -> Option<NaiveDate> {
    NaiveDate::parse_from_str(s, "%Y-%m-%d").ok()
}

/// The open actions a brief is about: the user's own and the delegated ones.
fn open_actions(inputs: &Inputs) -> Vec<Row<'_>> {
    let ours = |a: &&ini::Action| a.status == Status::Open && matches!(a.owner, Some(Owner::Me | Owner::Delegated));
    inputs.initiatives.iter().flat_map(|i| i.actions.iter().filter(ours).map(move |a| (i, a))).collect()
}

fn delegated(a: &ini::Action) -> bool {
    a.owner == Some(Owner::Delegated)
}

fn person(a: &ini::Action) -> Option<&str> {
    a.person.as_deref().filter(|_| delegated(a))
}

fn to_chase(a: &ini::Action, today: &str) -> bool {
    delegated(a) && ini::chase_from(a).is_some_and(|d| d.as_str() < today)
}

impl Known {
    /// The same action: by its id on its page, else by its words and whose it is, so one moved to
    /// another initiative isn't new.
    fn is(&self, (i, a): Row) -> bool {
        (!self.id.is_empty() && self.id == a.id && self.initiative == ini_link(i))
            || (self.text.trim() == a.text.trim() && self.person.as_deref() == person(a))
    }
}

/// Active initiatives whose every action is closed.
fn can_archive(inputs: &Inputs) -> Vec<String> {
    let done = |i: &&Initiative| {
        i.path != ini::UNFILED && i.status == "active" && !i.actions.is_empty() && i.actions.iter().all(|a| a.status != Status::Open)
    };
    inputs.initiatives.iter().filter(done).map(ini_link).collect()
}

/// What a brief made at `at_ms` from `inputs` knew.
pub fn snapshot(inputs: &Inputs, at_ms: i64, away: bool, full: bool) -> Snapshot {
    let actions = open_actions(inputs)
        .into_iter()
        .map(|(i, a)| Known {
            id: a.id.clone(),
            initiative: ini_link(i),
            text: a.text.clone(),
            person: person(a).map(String::from),
            due: a.due.clone(),
            chase: to_chase(a, &inputs.today),
        })
        .collect();
    Snapshot { day: inputs.today.clone(), at_ms, away, full, actions, archive: can_archive(inputs) }
}

/// What a brief from before snapshots were kept knew, read from its text: it listed every open
/// action. None for one that didn't.
pub fn from_note(text: &str, day: &str, at_ms: i64) -> Option<Snapshot> {
    let text = text.replace("\r\n", "\n");
    let section = |h: &str| text.split(&format!("## {h}\n")).nth(1).map(|s| s.split("\n## ").next().unwrap_or(s).to_string());
    let (mine, waiting) = (section("Your actions")?, section("Waiting for")?);
    let read = |l: &str, theirs: bool| {
        let (words, rest) = l.strip_prefix("- ")?.rsplit_once(" — [[")?;
        let (initiative, when) = rest.split_once("]]")?;
        let (person, words) = match words.split_once(": ").filter(|_| theirs) {
            Some((p, w)) => (Some(p.to_string()), w),
            None => (None, words),
        };
        let due = when.split_once("due ").map(|(_, d)| d.chars().take(10).collect::<String>()).filter(|d| day_of(d).is_some());
        Some(Known { id: String::new(), initiative: initiative.into(), text: words.into(), person, due, chase: when.contains("chase it") })
    };
    let actions = mine.lines().filter_map(|l| read(l, false)).chain(waiting.lines().filter_map(|l| read(l, true))).collect();
    let archive = section("You can archive")
        .unwrap_or_default()
        .lines()
        .filter_map(|l| Some(l.strip_prefix("- [[")?.split_once("]]")?.0.to_string()))
        .collect();
    Some(Snapshot { day: day.into(), at_ms, away: false, full: true, actions, archive })
}

/// The brief the one for `day` is compared with: the last ordinary one before it.
pub fn base<'a>(kept: &'a [Snapshot], day: &str) -> Option<&'a Snapshot> {
    kept.iter().filter(|s| !s.away && s.day.as_str() < day).max_by(|a, b| a.day.cmp(&b.day))
}

/// Whether `day`'s brief lists every open action: the first of its week does.
pub fn lists_all(kept: &[Snapshot], day: &str) -> bool {
    let Some(d) = day_of(day) else { return true };
    let monday = (d - Duration::days(d.weekday().num_days_from_monday().into())).to_string();
    !kept.iter().any(|s| s.full && !s.away && s.day.as_str() >= monday.as_str() && s.day.as_str() < day)
}

fn head(today: &str) -> String {
    let day = day_of(today).map(|d| d.format("%A %-d %B %Y").to_string()).unwrap_or(today.into());
    format!("---\ntype: brief\ndate: {today}\n---\n\n# Brief, {day}\n\n")
}

/// A brief and whether there's anything in it: one with nothing to say isn't written on schedule.
#[derive(Debug, Clone, PartialEq)]
pub struct Brief {
    pub text: String,
    pub says_something: bool,
}

/// How a brief is laid out.
#[derive(Debug, Clone, Copy, Default)]
pub struct Layout {
    /// Every open action is listed, not counted (the week's first brief).
    pub full: bool,
    /// The first brief since the user was away.
    pub catch_up: bool,
}

fn count(n: usize, what: &str) -> String {
    format!("{n} {what}{}", if n == 1 { "" } else { "s" })
}

/// The brief, whole: its properties, then Themes (the model's, or a line saying nothing came in),
/// what's new and closed since `base`, what's due soon, what to chase, and what can be archived.
/// Each action is in one place only; the ones with nothing to say are counted, or listed when
/// `layout.full`. With no `base` nothing can be new, and every action is listed.
pub fn render(inputs: &Inputs, themes: Option<&str>, base: Option<&Snapshot>, layout: Layout) -> Brief {
    let today = inputs.today.as_str();
    let full = layout.full || base.is_none();
    let since = if layout.catch_up { "while you were away" } else { "since the last brief" };
    let themes = themes.map(str::trim);
    let mut out = head(today);
    if let Some(b) = base.filter(|_| layout.catch_up) {
        out.push_str(&format!("Welcome back. This covers everything since {}.\n\n", b.day));
    }
    out.push_str("## Themes\n\n");
    match themes {
        Some(t) if !t.is_empty() => out.push_str(&format!("{t}\n\n")),
        Some(_) => out.push_str(&format!("Nothing worth a theme came in {since}.\n\n")),
        None if inputs.arrived.is_empty() => out.push_str(&format!("Nothing new came in {since}.\n\n")),
        None => out.push_str(&format!("{} source(s) came in; their themes weren't written.\n\n", inputs.arrived.len())),
    }
    let mut says_something = themes.is_some_and(|t| !t.is_empty());

    let soon = day_of(today).map(|d| (d + Duration::days(SOON_DAYS)).to_string()).unwrap_or_default();
    let (mut new, mut due, mut chase, mut rest) = (Vec::new(), Vec::new(), Vec::new(), Vec::new());
    for row in open_actions(inputs) {
        let a = row.1;
        let known = base.and_then(|b| b.actions.iter().find(|k| k.is(row)));
        if base.is_some() && known.is_none() {
            new.push(row);
        } else if to_chase(a, today) {
            // Said when it's first to be chased, then once a week.
            if full || known.is_some_and(|k| !k.chase) {
                chase.push(row);
            } else {
                rest.push(row);
            }
        } else if a.due.as_deref().is_some_and(|d| d <= soon.as_str()) {
            due.push(row);
        } else {
            rest.push(row);
        }
    }
    // The user's own before the delegated, each by date, those with none last.
    let by_date = |rows: &mut Vec<Row>| {
        rows.sort_by_key(|(_, a)| {
            let d = if delegated(a) { ini::chase_from(a) } else { a.due.clone() };
            (delegated(a), d.is_none(), d)
        })
    };
    let mut list = |heading: &str, mut rows: Vec<Row>| {
        if rows.is_empty() {
            return;
        }
        by_date(&mut rows);
        says_something = true;
        let lines: Vec<String> = rows.iter().map(|(i, a)| action_line(i, a, today)).collect();
        out.push_str(&format!("## {heading}\n\n{}\n\n", lines.join("\n")));
    };
    list(if layout.catch_up { "New while you were away" } else { "New since the last brief" }, new);

    let closed: Vec<String> = base
        .iter()
        .flat_map(|b| b.actions.iter())
        .filter_map(|k| {
            let rows = || inputs.initiatives.iter().chain(&inputs.finished).flat_map(|i| i.actions.iter().map(move |a| (i, a)));
            let hits: Vec<Row> = rows().filter(|r| k.is(*r)).collect();
            // Open anywhere (moved, or said again) isn't closed.
            let (i, a) = *hits.first().filter(|_| hits.iter().all(|(_, a)| a.status != Status::Open))?;
            let who = person(a).map(|p| format!("{p}: ")).unwrap_or_default();
            let how = if a.status == Status::Dropped { " · dropped" } else { "" };
            Some(format!("- {who}{} — [[{}]]{how}", a.text, ini_link(i)))
        })
        .collect();
    let closed_heading = if layout.catch_up { "Closed while you were away" } else { "Closed since the last brief" };
    let closed = (!closed.is_empty()).then(|| format!("## {closed_heading}\n\n{}\n\n", closed.join("\n")));

    list("Due soon", due);
    list("To chase", chase);
    if full {
        let (theirs, mine): (Vec<Row>, Vec<Row>) = rest.into_iter().partition(|(_, a)| delegated(a));
        list("Your other actions", mine);
        list("Also waiting for", theirs);
    } else if !rest.is_empty() {
        let theirs = rest.iter().filter(|(_, a)| delegated(a)).count();
        let mine = rest.len() - theirs;
        let what: Vec<String> =
            [(mine, "other action"), (theirs, "other waiting-for")].into_iter().filter(|(n, _)| *n > 0).map(|(n, w)| count(n, w)).collect();
        let verb = if rest.len() == 1 { "is" } else { "are" };
        out.push_str(&format!("{} {verb} unchanged; the first brief of each week lists them.\n\n", what.join(" and ")));
    }
    if let Some(c) = closed {
        says_something = true;
        out.push_str(&c);
    }

    // What can go: an initiative whose every action is closed (said once, then weekly), and the
    // sources nothing came of.
    let mut archive: Vec<String> = can_archive(inputs)
        .into_iter()
        .filter(|i| full || !base.is_some_and(|b| b.archive.contains(i)))
        .map(|i| format!("- [[{i}]]: every action is done or dropped; set its status to done"))
        .collect();
    says_something |= !archive.is_empty();
    let quiet: Vec<&str> = inputs.arrived.iter().filter(|a| a.quiet).map(|a| a.rel.as_str()).collect();
    archive.extend(quiet_line(&quiet));
    if !archive.is_empty() {
        out.push_str(&format!("## You can archive\n\n{}\n", archive.join("\n")));
    }
    Brief { text: format!("{}\n", out.trim_end()), says_something }
}

/// The brief for a day the user is away: only what's new (or newly dated) since the last brief,
/// away or not, and due before they're back on `until`. None when there's nothing, or no earlier
/// brief to tell by.
pub fn while_away(inputs: &Inputs, kept: &[Snapshot], until: &str) -> Option<String> {
    let last = kept.iter().filter(|s| s.day < inputs.today).max_by(|a, b| a.day.cmp(&b.day))?;
    let mut rows: Vec<Row> = open_actions(inputs)
        .into_iter()
        .filter(|r| r.1.due.as_deref().is_some_and(|d| d < until))
        .filter(|r| last.actions.iter().find(|k| k.is(*r)).is_none_or(|k| k.due != r.1.due))
        .collect();
    if rows.is_empty() {
        return None;
    }
    rows.sort_by_key(|(_, a)| a.due.clone());
    let lines: Vec<String> = rows.iter().map(|(i, a)| action_line(i, a, &inputs.today)).collect();
    Some(format!(
        "{}You're away until {until}. This is new and due before then; the rest waits for your catch-up brief.\n\n## Due before you're back\n\n{}\n",
        head(&inputs.today),
        lines.join("\n")
    ))
}

/// The model's Themes: its answer as markdown, without a heading of its own or a code fence.
pub fn themes_of(answer: &str) -> String {
    let t = answer.trim();
    let t = t.strip_prefix("```markdown").or_else(|| t.strip_prefix("```md")).or_else(|| t.strip_prefix("```")).unwrap_or(t);
    let t = t.strip_suffix("```").unwrap_or(t).trim();
    let t = t.strip_prefix("## Themes").or_else(|| t.strip_prefix("# Themes")).unwrap_or(t);
    // A "See [[…]], [[…]] and [[…]]." the model added anyway: the brief names no sources.
    let t = SEE.replace_all(t.trim(), "").to_string();
    // What the model answers when nothing is worth a theme.
    if t.trim_end_matches('.').eq_ignore_ascii_case("nothing") {
        return String::new();
    }
    t
}

/// A sentence that only lists links: `See [[A]], [[B]] and [[C]].`
static SEE: std::sync::LazyLock<regex::Regex> =
    std::sync::LazyLock::new(|| regex::Regex::new(r" ?\bSee (?:\[\[[^\]]+\]\](?:, | and |,? and )?)+\.?").unwrap());

#[cfg(test)]
mod tests {
    use super::*;

    const LAUNCH: &str = "---\ntype: initiative\nname: Orbit launch\n---\n## Actions\n\n- Confirm the date [owner:: me] [status:: open] [due:: 2026-11-10] ^a-1\n- Draft FAQ [owner:: me] [status:: open] [task:: [[Me. To Do List]]] ^a-2\n- Brief support [delegated:: Lena] [since:: 2026-11-01] [status:: open] ^a-3\n- Book room [delegated:: Maya] [status:: open] [due:: 2026-12-01] ^a-4\n- Sign off [owner:: Sam] [status:: open] ^a-5\n";
    const OLD: &str = "---\ntype: initiative\nname: Pilot\n---\n## Actions\n\n- Run the pilot [owner:: me] [status:: done] ^a-9\n";

    fn vault() -> tempfile::TempDir {
        let t = tempfile::tempdir().unwrap();
        let w = |rel: &str, text: &str| {
            let p = t.path().join(rel);
            std::fs::create_dir_all(p.parent().unwrap()).unwrap();
            std::fs::write(p, text).unwrap();
        };
        w("wiki/initiatives/Orbit launch.md", LAUNCH);
        w("wiki/initiatives/Pilot.md", OLD);
        w("wiki/initiatives/Done one.md", "---\ntype: initiative\nstatus: done\n---\n## Actions\n\n- x [owner:: me] ^a-8\n");
        w("sources/emails/Email. Thread. Launch - 2026-11-17.md", "---\nfrom: Maya\n---\n# Launch\n\nThe launch moves to 28 November.");
        w("sources/Email. Thread. Newsletter - 2026-11-17.md", "Our newsletter.");
        t
    }

    #[test]
    fn a_brief_lays_out_actions_waiting_fors_and_what_can_go() {
        let t = vault();
        let i = gather(t.path(), "2026-11-18", 0, |p| p.contains("Newsletter"));
        assert_eq!(i.initiatives.iter().map(|x| x.name.as_str()).collect::<Vec<_>>(), ["Orbit launch", "Pilot"]);
        assert_eq!(i.arrived.len(), 2);
        // The first brief there is lists everything, each action once.
        let text = render(&i, Some("**Launch date moves.** It's now 28 November."), None, Layout::default()).text;
        assert!(
            text.starts_with(
                "---\ntype: brief\ndate: 2026-11-18\n---\n\n# Brief, Wednesday 18 November 2026\n\n## Themes\n\n**Launch date"
            ),
            "{text}"
        );
        assert_eq!(section(&text, "Due soon"), "- Confirm the date — [[Orbit launch]] · overdue, due 2026-11-10, in the Inbox");
        assert_eq!(section(&text, "To chase"), "- Lena: Brief support — [[Orbit launch]] · since 2026-11-01, chase it, in the Inbox");
        assert_eq!(section(&text, "Your other actions"), "- Draft FAQ — [[Orbit launch]]");
        assert_eq!(section(&text, "Also waiting for"), "- Maya: Book room — [[Orbit launch]] · due 2026-12-01, in the Inbox");
        assert_eq!(
            section(&text, "You can archive"),
            "- [[Pilot]]: every action is done or dropped; set its status to done\n- 1 source read with nothing in it for your initiatives or the wiki: Newsletter. They're in Sources; nothing needs doing."
        );
        // No tasks: nothing in it is a checkbox.
        assert!(!text.contains("- [ ]"));
    }

    fn section(text: &str, h: &str) -> String {
        text.split(&format!("## {h}\n\n")).nth(1).unwrap_or("").split("\n\n").next().unwrap().trim().to_string()
    }

    fn page(t: &tempfile::TempDir, text: &str) {
        std::fs::write(t.path().join("wiki/initiatives/Orbit launch.md"), text).unwrap();
    }

    #[test]
    fn the_next_brief_says_only_what_changed() {
        let t = vault();
        let first = snapshot(&gather(t.path(), "2026-11-18", i64::MAX, |_| false), 1, false, true);
        let next = |day: &str, layout| render(&gather(t.path(), day, i64::MAX, |_| false), None, Some(&first), layout);
        let same = next("2026-11-19", Layout::default());
        assert_eq!(section(&same.text, "Due soon"), "- Confirm the date — [[Orbit launch]] · overdue, due 2026-11-10, in the Inbox");
        assert!(
            same.text.ends_with("1 other action and 2 other waiting-fors are unchanged; the first brief of each week lists them.\n"),
            "{}",
            same.text
        );
        assert!(!same.text.contains("Draft FAQ") && !same.text.contains("## To chase") && !same.text.contains("Pilot"));

        page(
            &t,
            &LAUNCH
                .replace("Confirm the date [owner:: me] [status:: open]", "Confirm the date [owner:: me] [status:: done]")
                .replace("^a-5\n", "^a-5\n- Order cake [owner:: me] [status:: open] ^a-6\n"),
        );
        let b = next("2026-11-19", Layout::default());
        assert_eq!(section(&b.text, "New since the last brief"), "- Order cake — [[Orbit launch]] · in the Inbox");
        assert_eq!(section(&b.text, "Closed since the last brief"), "- Confirm the date — [[Orbit launch]]");
        // Maya's is late from 2 December: said that day, as nothing had said it before.
        assert_eq!(
            section(&next("2026-12-02", Layout::default()).text, "To chase"),
            "- Maya: Book room — [[Orbit launch]] · due 2026-12-01, chase it, in the Inbox"
        );
        let back = next("2026-12-07", Layout { full: true, catch_up: true }).text;
        assert!(back.contains("Welcome back. This covers everything since 2026-11-18.") && back.contains("## New while you were away"));
        assert_eq!(back.matches("Order cake").count(), 1);
        assert_eq!(section(&back, "Your other actions"), "- Draft FAQ — [[Orbit launch]]");
    }

    #[test]
    fn with_nothing_changed_there_is_nothing_to_say() {
        let t = vault();
        page(&t, "---\ntype: initiative\nname: Orbit launch\n---\n## Actions\n\n- Draft FAQ [owner:: me] [status:: open] ^a-2\n");
        let i = gather(t.path(), "2026-11-19", i64::MAX, |_| false);
        let s = snapshot(&i, 1, false, true);
        assert!(!render(&i, None, Some(&s), Layout::default()).says_something);
        assert!(render(&i, None, Some(&s), Layout { full: true, catch_up: false }).says_something);
        assert!(render(&i, Some("**A.** b"), Some(&s), Layout::default()).says_something);
    }

    #[test]
    fn a_brief_while_away_is_only_what_cannot_wait() {
        let t = vault();
        let at = |day: &str| gather(t.path(), day, i64::MAX, |_| false);
        let mut kept = vec![snapshot(&at("2026-11-18"), 1, false, true)];
        assert!(while_away(&at("2026-11-19"), &kept, "2026-12-07").is_none());
        page(&t, &LAUNCH.replace("^a-5\n", "^a-5\n- Pay deposit [owner:: me] [status:: open] [due:: 2026-12-03] ^a-6\n- Plan party [owner:: me] [status:: open] [due:: 2026-12-07] ^a-7\n"));
        let text = while_away(&at("2026-11-20"), &kept, "2026-12-07").unwrap();
        assert_eq!(section(&text, "Due before you're back"), "- Pay deposit — [[Orbit launch]] · due 2026-12-03, in the Inbox");
        assert!(!text.contains("Plan party"));
        kept.push(snapshot(&at("2026-11-20"), 2, true, false));
        // Said once; and the catch-up still compares with the brief before they went.
        assert!(while_away(&at("2026-11-21"), &kept, "2026-12-07").is_none());
        assert_eq!(base(&kept, "2026-12-07").unwrap().day, "2026-11-18");
    }

    #[test]
    fn the_weeks_first_brief_lists_all() {
        let s = |day: &str, full| Snapshot { day: day.into(), at_ms: 0, away: false, full, actions: vec![], archive: vec![] };
        // 2026-11-16 is a Monday.
        let kept = [s("2026-11-13", true), s("2026-11-17", true), s("2026-11-18", false)];
        assert!(!lists_all(&kept, "2026-11-19"));
        assert!(lists_all(&kept, "2026-11-23") && lists_all(&kept, "2026-11-17") && lists_all(&[], "2026-11-19"));
    }

    #[test]
    fn a_brief_from_before_snapshots_is_read_from_its_text() {
        let old = "# Brief\n\n## Themes\n\nNone.\n\n## Your actions\n\n- Confirm the date — [[Orbit launch]] · due 2026-11-20\n- Draft FAQ — [[Orbit launch]]\n\n## Waiting for\n\n- Lena: Brief support — [[Orbit launch]] · since 2026-11-01, chase it, in the Inbox\n\n## You can archive\n\n- [[Pilot]]: every action is done or dropped; set its status to done\n";
        let s = from_note(old, "2026-11-17", 5).unwrap();
        assert_eq!(s.actions.len(), 3);
        assert_eq!(s.actions[0].due.as_deref(), Some("2026-11-20"));
        assert_eq!((s.actions[2].person.as_deref(), s.actions[2].text.as_str(), s.actions[2].chase), (Some("Lena"), "Brief support", true));
        assert_eq!(s.archive, ["Pilot"]);
        let t = vault();
        let text = render(&gather(t.path(), "2026-11-18", i64::MAX, |_| false), None, Some(&s), Layout::default()).text;
        assert_eq!(section(&text, "New since the last brief"), "- Maya: Book room — [[Orbit launch]] · due 2026-12-01, in the Inbox");
        // One that listed only changes can't be compared with.
        assert!(from_note("## Themes\n\nx\n\n## Due soon\n\n- y\n", "2026-11-17", 5).is_none());
    }

    #[test]
    fn with_nothing_new_there_is_no_model_call() {
        let t = vault();
        let far = i64::MAX;
        let i = gather(t.path(), "2026-11-18", far, |_| false);
        assert!(i.arrived.is_empty() && prompt(&i).is_none());
        assert!(render(&i, None, None, Layout::default()).text.contains("## Themes\n\nNothing new came in since the last brief."));
        let i = gather(t.path(), "2026-11-18", 0, |_| false);
        let p = prompt(&i).unwrap();
        assert!(p.contains("## [[Email. Thread. Launch - 2026-11-17]]\n\n# Launch\n\nThe launch moves to 28 November."), "{p}");
        assert!(p.contains("- [[Orbit launch]]: 5 open action(s)"), "{p}");
    }

    #[test]
    fn sources_nothing_came_of_are_one_line_by_conversation() {
        let rels = [
            "sources/Slack. Chat. Jonas - 2026-11-12.md",
            "sources/Slack. Chat. Jonas - 2026-11-13.md",
            "sources/Slack. Chat. Jonas - 2026-11-16.md",
            "sources/Slack. Chat. Lena - 2026-11-16.md",
            "sources/Teams. Chat. Lena - 2026-11-17.md",
            "sources/Email. Thread. Launch - 2026-11-17.md",
            "sources/Slack. Chat. Ops - 2026-11-17.md",
            "sources/Slack. Chat. Pricing - 2026-11-17.md",
            "sources/Slack. Chat. Support - 2026-11-17.md",
        ];
        assert_eq!(
            quiet_line(&rels).unwrap(),
            "- 9 sources read with nothing in them for your initiatives or the wiki: Jonas (3), Lena (2), Launch, Ops, Pricing and 1 more. They're in Sources; nothing needs doing."
        );
        assert!(quiet_line(&[]).is_none());
    }

    #[test]
    fn the_models_themes_without_fence_or_heading() {
        assert_eq!(themes_of("```markdown\n## Themes\n\n**A.** b\n```"), "**A.** b");
        assert_eq!(themes_of("**A.** b"), "**A.** b");
        assert_eq!(themes_of("Nothing."), "");
        assert_eq!(
            themes_of("**Launch** It moved. See [[Mail - 1]], [[Chat - 2]] and [[Chat - 3]]. Initiative: [[Orbit launch]]."),
            "**Launch** It moved. Initiative: [[Orbit launch]]."
        );
    }
}
