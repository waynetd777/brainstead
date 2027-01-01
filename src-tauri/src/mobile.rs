// Copyright © 2026 Wayne Davies. Free software under the GNU General Public License, version 3 or later.
// See LICENSE for the full text.
// SPDX-License-Identifier: GPL-3.0-or-later

//! Mobile sync (Settings › Mobile sync): the paired phones and tablets sync with the vault open here,
//! over the local network (brainstead-sync's host). What's done on one is done here through the app:
//! refused while the vault is read-only, and recorded in Changes, with Revert.

use std::path::{Path, PathBuf};
use std::sync::Arc;

use brainstead_core::changes::{from_texts, Change, Instruction, Status, Store};
use brainstead_core::proposals::{self, Kind, Origin};
use brainstead_core::trash;
use brainstead_sync::actions::{Action, Received, What};
use brainstead_sync::files::Capture;
use brainstead_sync::host::{local_ip, Desktop, DeviceInfo, Host};
use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager};

use crate::changes::{emit_changed, submit, Submit};
use crate::edits::{writable, written, EditError, Res};
use crate::platform;
use crate::vault::VaultService;
use crate::AppState;

/// The origin kind of what was done on a phone or tablet; the label is the device's name.
pub const ORIGIN: &str = "mobile";

struct Mac(AppHandle);

fn host(app: &AppHandle) -> Arc<Host> {
    app.state::<Arc<Host>>().inner().clone()
}

pub fn new(app: &AppHandle) -> Arc<Host> {
    Host::new(Mac(app.clone()), platform::data_dir())
}

/// At the start, and when the switch in Settings changes.
pub fn start(app: &AppHandle) {
    let h = host(app);
    // Waits for the port when one was just let go.
    std::thread::spawn(move || h.start());
}

impl Desktop for Mac {
    fn enabled(&self) -> bool {
        crate::lock(&self.0.state::<AppState>().settings).mobile_sync
    }

    fn root(&self) -> Result<PathBuf, String> {
        self.0.state::<VaultService>().root().ok_or_else(|| "No vault is open in Brainstead on the computer.".into())
    }

    fn sources(&self) -> bool {
        crate::lock(&self.0.state::<AppState>().settings).mobile_sources
    }

    fn excluded(&self) -> Vec<String> {
        crate::lock(&self.0.state::<AppState>().settings).excluded.clone()
    }

    fn captures(&self) -> Vec<Capture> {
        let Ok(root) = self.root() else { return vec![] };
        let waiting = crate::gtd::captures(&self.0.state::<VaultService>(), &root);
        waiting.into_iter().map(|i| Capture { path: i.path, what: i.line_text, stamp: i.stamp }).collect()
    }

    fn apply(&self, device: &str, a: &Action) -> Result<Received, String> {
        let name = host(&self.0).list().unwrap_or_default().into_iter().find(|d| d.id == device).map(|d| d.name);
        let origin = Origin { kind: ORIGIN.into(), label: name, run: Some(format!("{ORIGIN}-{device}-{}", a.id)), ..Default::default() };
        let problem = match done(&self.0, a, origin) {
            Ok(p) => p,
            // These may pass: the device keeps what it did and sends it again.
            Err(e) if matches!(e.code(), "io" | "read-only") => return Err(e.message().to_string()),
            Err(e) if e.code() == "stale" => Some("It was changed on the computer first, so this was left as the computer has it.".into()),
            Err(e) => Some(e.message().to_string()),
        };
        Ok(Received { at: chrono::Utc::now().timestamp_millis(), label: a.label.clone(), problem })
    }

    fn changed(&self) {
        let _ = self.0.emit("mobile-sync-changed", ());
    }

    fn name(&self) -> String {
        platform::computer_name()
    }
}

/// Does an action. Answers why it's not done, when it's waiting for the user.
fn done(app: &AppHandle, a: &Action, origin: Origin) -> Res<Option<String>> {
    writable(&app.state::<AppState>())?;
    let root = Mac(app.clone()).root()?;
    // A rename and a move to the Trash as any other change's: held when they touch a template.
    let moved = |page: &str, kind, how| {
        let o = submit(app, Submit::new(page, kind, &a.label, "", origin.clone(), how))?;
        Ok((!o.applied).then(|| "It’s waiting for you in Changes, on the computer.".to_string()))
    };
    match &a.what {
        What::Rename { from, to, .. } => return moved(from, Kind::Rename, Instruction::Rename { to: to.clone() }),
        What::Trash { path } => return moved(path, Kind::Trash, Instruction::Trash),
        What::Restore { path } => {
            let Some(e) = trash::list(&root).into_iter().find(|e| e.original_rel == *path) else {
                return Ok(Some("It isn’t in the Trash on the computer any more.".into()));
            };
            tauri::async_runtime::block_on(crate::notes::trash_restore(app.clone(), e.id, None))?;
            return Ok(None);
        }
        _ => {}
    }
    let paths = a.paths();
    let texts = crate::edits::writing_now(|| {
        let before: Vec<_> = paths.iter().map(|p| read(&root.join(p))).collect();
        let out = a.apply(&root, None);
        let texts: Vec<_> = paths.iter().zip(before).map(|(p, b)| (p, b, read(&root.join(p)))).collect();
        // What was done before a failure is indexed and recorded too.
        Ok((out, texts))
    });
    let (out, texts) = texts?;
    let touched: Vec<_> = texts.into_iter().filter(|(_, b, now)| b != now).collect();
    if !touched.is_empty() {
        written(app, &touched.iter().map(|(p, ..)| root.join(p)).collect::<Vec<_>>());
        for (page, before, after) in touched {
            if let Err(e) = record(page, before.as_deref(), after.as_deref(), a, &origin) {
                crate::applog!("recording what was done to {page} on a phone or tablet: {e}");
            }
        }
        emit_changed(app);
    }
    out.map_err(EditError::from)?;
    if let Some((path, out)) = a.what.settles() {
        crate::gtd::capture_settled(path, out, matches!(a.what, What::Keep { .. }))?;
        // Not in the vault, so no change to a file says so.
        let _ = app.emit("inbox-changed", ());
    }
    Ok(None)
}

fn read(p: &Path) -> Option<String> {
    std::fs::read(p).ok().map(|b| String::from_utf8_lossy(&b).into_owned())
}

/// In Changes, as applied. A page taken away again (a new project undone on the phone) has nothing to
/// revert to, so it isn't recorded.
fn record(page: &str, before: Option<&str>, after: Option<&str>, a: &Action, origin: &Origin) -> Result<(), String> {
    let Some(after) = after else { return Ok(()) };
    let st = Store::new(&platform::data_dir());
    let kind = if before.is_none() { Kind::New } else { Kind::Edit };
    let mut c = Change::new(page, kind, &a.label, "", origin.clone(), None, from_texts(before, after));
    c.before = before.map(|t| st.put_text(t)).transpose()?;
    c.after = Some(st.put_text(after)?);
    c.status = Status::Applied;
    c.decided = Some(proposals::now_local());
    st.save(&c)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Showing {
    digits: String,
    /// In milliseconds.
    until: i64,
}

/// The pane, but for its two switches, which are settings.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MobileSync {
    devices: Vec<DeviceInfo>,
    code: Option<Showing>,
    /// For typing into a phone that doesn't find this computer.
    address: String,
    computer: String,
}

fn status(h: &Host) -> Result<MobileSync, String> {
    let port = h.port();
    let ip = local_ip();
    let address = match port {
        0 => String::new(),
        brainstead_sync::host::PORT => ip,
        p => format!("{ip}:{p}"),
    };
    let code = h.code().map(|(digits, until)| Showing { digits, until });
    Ok(MobileSync { devices: h.list()?, code, address, computer: platform::computer_name() })
}

#[tauri::command]
pub async fn mobile_sync_status(app: AppHandle) -> Result<MobileSync, String> {
    crate::blocking(move || status(&host(&app))).await
}

/// Shows a pairing code.
#[tauri::command]
pub async fn mobile_sync_code(app: AppHandle) -> Result<MobileSync, String> {
    crate::blocking(move || {
        let h = host(&app);
        if !Mac(app.clone()).enabled() {
            return Err("Mobile sync is off. Turn it on in Settings › Mobile sync first.".into());
        }
        h.new_code()?;
        let _ = app.emit("mobile-sync-changed", ());
        status(&h)
    })
    .await
}

#[tauri::command]
pub async fn mobile_sync_cancel(app: AppHandle) -> Result<MobileSync, String> {
    crate::blocking(move || {
        let h = host(&app);
        h.cancel_code();
        let _ = app.emit("mobile-sync-changed", ());
        status(&h)
    })
    .await
}

#[tauri::command]
pub async fn mobile_sync_remove(app: AppHandle, id: String) -> Result<MobileSync, String> {
    crate::blocking(move || {
        let h = host(&app);
        h.forget(&id)?;
        status(&h)
    })
    .await
}
