// Copyright © 2026 Wayne Davies. Free software under the GNU General Public License, version 3 or later.
// See LICENSE for the full text.
// SPDX-License-Identifier: GPL-3.0-or-later

//! Brainstead on a phone or tablet: the shared phone engine (brainstead-sync) with this device's storage,
//! its pairing and its web view. The pages are the browser prototype's.

use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Mutex, MutexGuard};

use brainstead_sync::client::{self, Link, LinkError, Pairing, Progress};
use brainstead_sync::files::Hashes;
use brainstead_sync::phone::Phone;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tauri::{AppHandle, Emitter, Manager, Wry};
use tauri_plugin_brainstead_native::{Found, Native};

/// The pairing as kept in the Keychain or the Keystore.
#[derive(Clone, Serialize, Deserialize)]
struct Kept {
    #[serde(flatten)]
    pairing: Pairing,
    /// Where the computer was last found.
    url: String,
    /// It doesn't know this device any more.
    #[serde(default)]
    removed: bool,
}

struct Mobile {
    dir: PathBuf,
    /// None only while it's being deleted.
    phone: Mutex<Option<Phone>>,
    hashes: Hashes,
    kept: Mutex<Option<Kept>>,
    syncing: Mutex<()>,
    /// The computer's files as of the last sync (`files::mark`).
    seen: Mutex<Option<String>>,
    /// The computer couldn't be reached last time.
    away: AtomicBool,
}

type Res<T> = Result<T, String>;

fn held<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

fn native(app: &AppHandle) -> tauri::State<'_, Native<Wry>> {
    app.state::<Native<Wry>>()
}

impl Mobile {
    fn open(dir: &std::path::Path) -> Res<Phone> {
        Phone::open(
            dir.join("vault"),
            dir.join("phone.json"),
            Some(&dir.join("index.db")),
        )
    }

    fn keep(&self, app: &AppHandle, k: Option<Kept>) -> Res<()> {
        let text = k
            .as_ref()
            .map(serde_json::to_string)
            .transpose()
            .map_err(|e| e.to_string())?;
        native(app).set_secret(text.as_deref())?;
        *held(&self.kept) = k;
        Ok(())
    }
}

async fn off<T: Send + 'static>(f: impl FnOnce() -> T + Send + 'static) -> Res<T> {
    tauri::async_runtime::spawn_blocking(f)
        .await
        .map_err(|e| e.to_string())
}

/// One of the pages' calls, under the desktop's own command names.
#[tauri::command]
async fn phone_call(app: AppHandle, cmd: String, args: Value) -> Result<Value, Value> {
    off(move || {
        let m = app.state::<Mobile>();
        let mut p = held(&m.phone);
        p.as_mut()
            .ok_or_else(|| json!({ "code": "io", "message": "The notes are being removed." }))?
            .call(&cmd, args)
    })
    .await
    .map_err(|e| json!({ "code": "io", "message": e }))?
}

/// The sync, as the pages show it (mobile/src/lab.ts).
#[tauri::command]
async fn sync_status(app: AppHandle) -> Res<Value> {
    off(move || {
        let m = app.state::<Mobile>();
        let kept = held(&m.kept).clone();
        let p = held(&m.phone);
        let p = p.as_ref().ok_or("The notes are being removed.")?;
        Ok(json!({
            "paired": kept.as_ref().map(|k| if k.removed { "removed" } else { "paired" }),
            "computer": kept.map(|k| k.pairing.name),
            "offline": m.away.load(Ordering::SeqCst),
            "lastSync": p.last_sync(),
            "queue": p.queue().iter().map(|a| json!({ "id": a.id, "at": a.at, "label": a.label })).collect::<Vec<_>>(),
            "problems": p.problems(),
            "unread": p.unread(),
        }))
    })
    .await?
}

#[tauri::command]
async fn sync_dismiss(app: AppHandle, id: String) -> Res<()> {
    off(move || {
        held(&app.state::<Mobile>().phone)
            .as_mut()
            .map_or(Ok(()), |p| p.dismiss(&id))
    })
    .await?
}

#[tauri::command]
async fn sync_find(app: AppHandle) -> Res<Vec<Found>> {
    off(move || native(&app).discover(true)).await?
}

fn url_of(f: &Found) -> String {
    format!("http://{}:{}", f.host, f.port)
}

/// An address typed in, as where to reach the computer.
fn url_at(host: &str, port: u16) -> Res<String> {
    let host = host.trim();
    if host.is_empty()
        || !host
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || ".-".contains(c))
    {
        return Err("That isn't an address.".into());
    }
    Ok(format!("http://{host}:{port}"))
}

/// The computer paired with is at `host` now: kept once it has answered there, for a network that
/// hides it from the search (`reach`).
#[tauri::command]
async fn sync_address(app: AppHandle, host: String, port: u16) -> Res<()> {
    off(move || {
        let url = url_at(&host, port)?;
        let m = app.state::<Mobile>();
        let _one = held(&m.syncing);
        let mut k = held(&m.kept)
            .clone()
            .filter(|k| !k.removed)
            .ok_or("This device isn't paired.")?;
        Link::new(&url, &k.pairing)
            .and_then(|mut l| l.hello(false))
            .map_err(|e| match e {
                LinkError::Away(_) => format!("Nothing answered at {}.", host.trim()),
                // Another computer's Brainstead, or one that has forgotten this device: which can't be told.
                LinkError::NotPaired => format!(
                    "That isn't {}, or it no longer knows this device.",
                    k.pairing.name
                ),
                LinkError::Failed(m) => m,
            })?;
        k.url = url;
        m.keep(&app, Some(k))?;
        m.away.store(false, Ordering::SeqCst);
        Ok(())
    })
    .await?
}

/// Pairs with the computer at `host` with the code it shows. Answers its name.
#[tauri::command]
async fn sync_pair(app: AppHandle, host: String, port: u16, code: String) -> Res<String> {
    off(move || {
        let url = url_at(&host, port)?;
        let m = app.state::<Mobile>();
        let _one = held(&m.syncing);
        client::hello(&url).map_err(|e| e.to_string())?;
        let name = native(&app)
            .device_name()
            .ok()
            .filter(|n| !n.is_empty())
            .unwrap_or_else(|| "Phone".into());
        let pairing = client::pair(&url, &code, &name).map_err(|e| e.to_string())?;
        let computer = pairing.name.clone();
        m.keep(
            &app,
            Some(Kept {
                pairing,
                url,
                removed: false,
            }),
        )?;
        m.away.store(false, Ordering::SeqCst);
        lock_by_default(&app);
        Ok(computer)
    })
    .await?
}

/// Where the paired computer is: where it last was, else looked for.
fn reach(app: &AppHandle, k: &Kept, ask: bool) -> Result<(Link, String), LinkError> {
    let mut link = Link::new(&k.url, &k.pairing)?;
    match link.hello(false) {
        Ok(()) => return Ok((link, k.url.clone())),
        // Something else may have its old address now, so one that fails there is looked for too.
        Err(LinkError::NotPaired | LinkError::Away(_) | LinkError::Failed(_)) => {}
    }
    let mut last = LinkError::Away("not found".into());
    for f in native(app).discover(ask).unwrap_or_default() {
        let url = url_of(&f);
        let mut link = Link::new(&url, &k.pairing)?;
        match link.hello(false) {
            Ok(()) => return Ok((link, url)),
            // Only the computer of this name can say it has forgotten this device.
            Err(LinkError::NotPaired) if f.name == k.pairing.name => last = LinkError::NotPaired,
            Err(_) => {}
        }
    }
    Err(last)
}

/// Syncs with the paired computer. `ask`: the user asked for it. `quick`: only if there's something to
/// send, or the computer says there's something new, and only where it last was. Answers how many files
/// changed.
#[tauri::command]
async fn sync_now(app: AppHandle, ask: bool, quick: Option<bool>) -> Result<usize, Value> {
    off(move || {
        let m = app.state::<Mobile>();
        // One at a time: an automatic one gives way to one under way.
        let _one = if ask {
            held(&m.syncing)
        } else {
            match m.syncing.try_lock() {
                Ok(g) => g,
                Err(_) => return Ok(0),
            }
        };
        let Some(mut k) = held(&m.kept).clone().filter(|k| !k.removed) else {
            return Err(LinkError::NotPaired);
        };
        let failed = |e: String| LinkError::Failed(e);
        if quick == Some(true) {
            let Ok(mark) = Link::new(&k.url, &k.pairing).and_then(|mut l| l.mark()) else {
                // The next whole one looks for it, and says so.
                return Ok(0);
            };
            let waiting = held(&m.phone)
                .as_ref()
                .is_some_and(|p| !p.queue().is_empty());
            // An older computer gives no mark: it's left to the whole sync each minute.
            if !waiting && (mark.is_none() || mark == *held(&m.seen)) {
                m.away.store(false, Ordering::SeqCst);
                return Ok(0);
            }
        }
        let out = reach(&app, &k, ask).and_then(|(mut link, url)| {
            if url != k.url {
                k.url = url;
                m.keep(&app, Some(k.clone())).map_err(failed)?;
            }
            let mut told = 0;
            let n = client::sync(
                &PhoneSlot(&m.phone),
                &m.hashes,
                &mut link,
                &m.dir.join("staging"),
                &mut |p: Progress| {
                    // Not for every small file.
                    if p.done == p.of || p.done >= told + p.of / 100 {
                        told = p.done;
                        let _ = app.emit("sync-progress", p);
                    }
                },
            )?;
            *held(&m.seen) = link.listed.take();
            Ok(n)
        });
        m.away
            .store(matches!(out, Err(LinkError::Away(_))), Ordering::SeqCst);
        if matches!(out, Err(LinkError::NotPaired)) {
            k.removed = true;
            m.keep(&app, Some(k)).map_err(failed)?;
        }
        out
    })
    .await
    .map_err(|e| json!({ "code": "io", "message": e }))?
    .map_err(|e| {
        let code = match e {
            LinkError::Away(_) => "away",
            LinkError::NotPaired => "not-paired",
            LinkError::Failed(_) => "io",
        };
        json!({ "code": code, "message": e.to_string() })
    })
}

struct PhoneSlot<'a>(&'a Mutex<Option<Phone>>);

impl client::Holder for PhoneSlot<'_> {
    fn with<T>(&self, f: impl FnOnce(&mut Phone) -> T) -> T {
        f(held(self.0)
            .as_mut()
            .expect("only removed under the syncing lock"))
    }
}

/// Forgets the computer and deletes the copy of the vault here.
#[tauri::command]
async fn sync_unpair(app: AppHandle) -> Res<()> {
    off(move || {
        let m = app.state::<Mobile>();
        let _one = held(&m.syncing);
        m.keep(&app, None)?;
        *held(&m.seen) = None;
        let mut p = held(&m.phone);
        // Its database is closed before the files go.
        *p = None;
        let gone = std::fs::remove_dir_all(&m.dir)
            .map_err(|e| format!("The notes couldn't all be deleted: {e}"));
        prepare(&app, &m.dir)?;
        *p = Some(Mobile::open(&m.dir)?);
        gone
    })
    .await?
}

/// A note's page as a PDF, by the device's own printing.
#[tauri::command]
async fn file_pdf(
    app: AppHandle,
    html: String,
    title: String,
    landscape: bool,
) -> Res<tauri::ipc::Response> {
    off(move || {
        let path = native(&app).pdf(&html, &title, landscape)?;
        let bytes = std::fs::read(&path).map_err(|e| format!("The PDF couldn't be read: {e}"));
        let _ = std::fs::remove_file(&path);
        bytes.map(tauri::ipc::Response::new)
    })
    .await?
}

/// `data`, in base64, in a file called `name` that other apps can be lent. The last one goes: by now
/// whoever it was for has it.
fn lent(app: &AppHandle, name: &str, data: &str) -> Res<String> {
    let name = std::path::Path::new(name)
        .file_name()
        .ok_or("The file needs a name.")?;
    let dir = app
        .path()
        .app_cache_dir()
        .map_err(|e| e.to_string())?
        .join("shared");
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let path = dir.join(name);
    let bytes = brainstead_sync::crypto::unb64(data)?;
    std::fs::write(&path, bytes).map_err(|e| e.to_string())?;
    Ok(path.to_string_lossy().into_owned())
}

#[tauri::command]
async fn file_share(app: AppHandle, name: String, mime: String, data: String) -> Res<()> {
    off(move || native(&app).share(&lent(&app, &name, &data)?, &mime)).await?
}

#[tauri::command]
async fn file_save(app: AppHandle, name: String, mime: String, data: String) -> Res<()> {
    off(move || {
        let path = lent(&app, &name, &data)?;
        let out = native(&app).save(&path, &mime);
        let _ = std::fs::remove_file(&path);
        out
    })
    .await?
}

#[tauri::command]
async fn lock_get(app: AppHandle) -> Res<Value> {
    off(move || {
        native(&app)
            .lock()
            .map(|l| json!({ "on": l.on.unwrap_or(false), "by": l.by }))
    })
    .await?
}

#[tauri::command]
async fn lock_set(app: AppHandle, on: bool) -> Res<Value> {
    off(move || {
        native(&app)
            .set_lock(on, true)
            .map(|l| json!({ "on": l.on.unwrap_or(false), "by": l.by }))
    })
    .await?
}

#[tauri::command]
async fn lock_tap(app: AppHandle) -> Res<()> {
    off(move || native(&app).tap()).await?
}

#[tauri::command]
async fn shared_take(app: AppHandle) -> Res<Value> {
    off(move || native(&app).shared_take().map(|l| json!(l))).await?
}

#[tauri::command]
async fn shared_done(app: AppHandle, id: String) -> Res<()> {
    off(move || native(&app).shared_done(&id)).await?
}

/// Locks the app when there are notes to protect, unless the user has said otherwise.
fn lock_by_default(app: &AppHandle) {
    let n = native(app);
    if n.lock().is_ok_and(|l| l.on.is_none() && l.by.is_some()) {
        let _ = n.set_lock(true, false);
    }
}

fn prepare(app: &AppHandle, dir: &std::path::Path) -> Res<()> {
    std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    native(app).protect(&dir.to_string_lossy())
}

/// Where the pages come from: only they may read an image's bytes, to put it in a PDF.
const PAGE: &str = if cfg!(target_os = "android") {
    "http://tauri.localhost"
} else {
    "tauri://localhost"
};

fn kind(path: &str) -> &'static str {
    match path
        .rsplit('.')
        .next()
        .unwrap_or_default()
        .to_ascii_lowercase()
        .as_str()
    {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "svg" => "image/svg+xml",
        "heic" => "image/heic",
        "avif" => "image/avif",
        "bmp" => "image/bmp",
        _ => "application/octet-stream",
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_brainstead_native::init())
        // The images in notes, by their path in the vault.
        .register_asynchronous_uri_scheme_protocol("vault", |ctx, req, out| {
            let app = ctx.app_handle().clone();
            tauri::async_runtime::spawn_blocking(move || {
                let rel =
                    percent_encoding::percent_decode_str(req.uri().path().trim_start_matches('/'))
                        .decode_utf8_lossy()
                        .into_owned();
                let file = app
                    .try_state::<Mobile>()
                    .and_then(|m| held(&m.phone).as_ref().and_then(|p| p.file(&rel)));
                let r = tauri::http::Response::builder();
                let r = match file.and_then(|f| std::fs::read(f).ok()) {
                    // An SVG may hold scripts: none run.
                    Some(b) => r
                        .header("Content-Type", kind(&rel))
                        .header("Access-Control-Allow-Origin", PAGE)
                        .header("Content-Security-Policy", "script-src 'none'")
                        .body(b),
                    None => r.status(404).body(Vec::new()),
                };
                if let Ok(r) = r {
                    out.respond(r);
                }
            });
        })
        .setup(|app| {
            let h = app.handle().clone();
            let dir = app.path().app_data_dir()?.join("notes");
            prepare(&h, &dir)?;
            let kept = native(&h)
                .secret()?
                .and_then(|t| serde_json::from_str(&t).ok());
            app.manage(Mobile {
                phone: Mutex::new(Some(Mobile::open(&dir)?)),
                dir,
                hashes: Hashes::default(),
                kept: Mutex::new(kept),
                syncing: Mutex::default(),
                seen: Mutex::new(None),
                away: AtomicBool::new(false),
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            phone_call,
            sync_status,
            sync_dismiss,
            sync_find,
            sync_pair,
            sync_address,
            sync_now,
            sync_unpair,
            file_pdf,
            file_share,
            file_save,
            lock_get,
            lock_set,
            lock_tap,
            shared_take,
            shared_done
        ])
        .run(tauri::generate_context!())
        .expect("Brainstead couldn't start");
}
