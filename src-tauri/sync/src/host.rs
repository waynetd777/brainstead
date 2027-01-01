// Copyright © 2026 Wayne Davies. Free software under the GNU General Public License, version 3 or later.
// See LICENSE for the full text.
// SPDX-License-Identifier: GPL-3.0-or-later

//! The desktop's side: a small HTTP server on the local network, announced over Bonjour, that the
//! paired phones and tablets sync through. It runs only while a device is paired or a pairing code is
//! showing, and answers only addresses on the local network.
//!
//! Pairing: the desktop shows a six-digit code for two minutes. Both sides agree a key with it (SPAKE2):
//! five wrong tries and the code is gone. The key is kept per device in `sync-devices.json`; removing a
//! device drops its key. What each device has sent is kept in `sync-done.json`, so an action that
//! arrives twice is done once.

use std::collections::HashMap;
use std::io::Read;
use std::net::IpAddr;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::Digest;

use crate::actions::{Action, Ledger, Received};
use crate::files::{self, Capture, Goes, Hashes, Want};
use crate::{crypto, now_ms, DEVICE_HEADER, SERVICE, VERSION};

/// Asked for first, so a firewall rule stays put; any free one if it's taken. The sibling apps have
/// the two below it, so all can run on one computer.
pub const PORT: u16 = 47617;
const CODE_FOR: i64 = 2 * 60_000;
const MAX_TRIES: u32 = 5;
const SMALL: usize = 4096;
/// Actions queued over days, or a long list of files wanted.
const BIG: usize = 32 << 20;
/// How many done actions are remembered.
const REMEMBERED: usize = 10_000;

/// What the app gives the server.
pub trait Desktop: Send + Sync + 'static {
    /// The vault open now.
    fn root(&self) -> Result<PathBuf, String>;
    /// Whether phones may sync at all. The server doesn't run without it.
    fn enabled(&self) -> bool {
        true
    }
    /// Whether `sources/` goes to phones.
    fn sources(&self) -> bool;
    /// Folders left out of Brainstead, by name: they don't go either.
    fn excluded(&self) -> Vec<String> {
        vec![]
    }
    /// What waits in the Inbox from `sources/`, as the Inbox lists it.
    fn captures(&self) -> Vec<Capture> {
        vec![]
    }
    /// Does one action on the vault, with the app's own checks. An error is one that may pass (the
    /// disk is full), so the phone keeps the action.
    fn apply(&self, device: &str, a: &Action) -> Result<Received, String>;
    /// The devices, or the code, changed.
    fn changed(&self) {}
    fn name(&self) -> String;
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
struct Device {
    id: String,
    name: String,
    key: String,
    paired: i64,
    #[serde(default)]
    seen: i64,
    /// The highest request counter taken from it: one no higher is a replay.
    #[serde(default)]
    ctr: u64,
    #[serde(default)]
    synced: i64,
}

impl Device {
    fn key(&self) -> Option<Vec<u8>> {
        crypto::unhex(&self.key).filter(|k| k.len() == 32)
    }
}

/// A device as Settings lists it.
#[derive(Debug, Serialize, Clone, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct DeviceInfo {
    pub id: String,
    pub name: String,
    pub paired: i64,
    pub seen: i64,
    /// When it last took the vault's files.
    pub synced: i64,
}

struct Code {
    code: String,
    until: i64,
    tries: u32,
    sessions: HashMap<String, (crypto::Shared, i64)>,
}

struct Running {
    port: u16,
    stop: Arc<AtomicBool>,
    /// Kept so the announcement lasts as long as the server.
    mdns: Option<mdns_sd::ServiceDaemon>,
}

pub struct Host {
    desktop: Box<dyn Desktop>,
    /// Where the devices and the done actions are kept.
    data: PathBuf,
    /// Held across every read-modify-write of `sync-devices.json`.
    devices: Mutex<()>,
    code: Mutex<Option<Code>>,
    /// Held while actions are done: one device at a time.
    acting: Mutex<()>,
    hashes: Hashes,
    running: Mutex<Option<Running>>,
    /// Tests: on this computer only, any port, unannounced.
    quiet: bool,
}

fn held<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

/// This computer's address on the local network, for typing into a phone that doesn't find it: the
/// one a connection out would use (connecting a UDP socket sends nothing).
pub fn local_ip() -> String {
    std::net::UdpSocket::bind("0.0.0.0:0")
        .and_then(|s| s.connect("192.0.2.1:9").and_then(|()| s.local_addr()))
        .map(|a| a.ip().to_string())
        .unwrap_or_default()
}

/// An address on the local network (or this computer): the only ones answered.
pub fn local_network(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(a) => a.is_private() || a.is_loopback() || a.is_link_local(),
        IpAddr::V6(a) => {
            let s = a.segments()[0];
            a.is_loopback()
                || (s & 0xffc0) == 0xfe80
                || (s & 0xfe00) == 0xfc00
                || a.to_ipv4_mapped().is_some_and(|v| local_network(IpAddr::V4(v)))
        }
    }
}

fn read_json<T: Default + serde::de::DeserializeOwned>(p: &Path) -> Result<T, String> {
    match std::fs::read(p) {
        // Said, not written over: a lost list of done actions would do them again.
        Ok(b) => serde_json::from_slice(&b).map_err(|e| format!("{} can't be read: {e}", p.display())),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(T::default()),
        Err(e) => Err(format!("{} can't be read: {e}", p.display())),
    }
}

fn write_json(p: &Path, v: &impl Serialize) -> Result<(), String> {
    let text = serde_json::to_vec_pretty(v).map_err(|e| e.to_string())?;
    // Made private before the keys go in.
    #[cfg(unix)]
    if !p.exists() {
        use std::os::unix::fs::OpenOptionsExt;
        let _ = std::fs::OpenOptions::new().write(true).create_new(true).mode(0o600).open(p);
    }
    brainstead_core::write::write_atomic(p, &text, false).map_err(|e| e.to_string())
}

impl Host {
    pub fn new(desktop: impl Desktop, data: PathBuf) -> Arc<Host> {
        Self::make(desktop, data, false)
    }

    /// For tests: answers this computer only, on any port, and isn't announced.
    pub fn quiet(desktop: impl Desktop, data: PathBuf) -> Arc<Host> {
        Self::make(desktop, data, true)
    }

    fn make(desktop: impl Desktop, data: PathBuf, quiet: bool) -> Arc<Host> {
        Arc::new(Host {
            desktop: Box::new(desktop),
            data,
            devices: Mutex::default(),
            code: Mutex::default(),
            acting: Mutex::default(),
            hashes: Hashes::default(),
            running: Mutex::default(),
            quiet,
        })
    }

    /// Runs the server if it's wanted, and stops it if not. Called when the app starts, and when it's
    /// switched on or off.
    pub fn start(self: &Arc<Self>) {
        self.update();
    }

    fn load(&self) -> Result<Vec<Device>, String> {
        read_json(&self.data.join("sync-devices.json"))
    }

    fn with_devices<T>(&self, f: impl FnOnce(&mut Vec<Device>) -> (T, bool)) -> Result<T, String> {
        let _held = held(&self.devices);
        let mut ds = self.load()?;
        let (out, changed) = f(&mut ds);
        if changed {
            write_json(&self.data.join("sync-devices.json"), &ds)?;
        }
        Ok(out)
    }

    pub fn list(&self) -> Result<Vec<DeviceInfo>, String> {
        self.with_devices(|ds| {
            let all =
                ds.iter().map(|d| DeviceInfo { id: d.id.clone(), name: d.name.clone(), paired: d.paired, seen: d.seen, synced: d.synced });
            (all.collect(), false)
        })
    }

    pub fn forget(self: &Arc<Self>, id: &str) -> Result<(), String> {
        self.with_devices(|ds| {
            ds.retain(|d| d.id != id);
            ((), true)
        })?;
        self.update();
        self.desktop.changed();
        Ok(())
    }

    /// A new pairing code, good for two minutes, and until when; the server is started for it.
    pub fn new_code(self: &Arc<Self>) -> Result<(String, i64), String> {
        let b = crypto::random(4)?;
        let code = format!("{:06}", u32::from_le_bytes([b[0], b[1], b[2], b[3]]) % 1_000_000);
        let until = now_ms() + CODE_FOR;
        *held(&self.code) = Some(Code { code: code.clone(), until, tries: 0, sessions: HashMap::new() });
        self.update();
        if self.port() == 0 {
            *held(&self.code) = None;
            return Err("This computer couldn't start listening for phones and tablets on this network.".into());
        }
        let me = Arc::downgrade(self);
        std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(CODE_FOR as u64 + 1000));
            let Some(me) = me.upgrade() else { return };
            let gone = {
                let mut c = held(&me.code);
                let mine = c.as_ref().is_some_and(|c| c.until == until);
                if mine {
                    *c = None;
                }
                mine
            };
            if gone {
                me.update();
                me.desktop.changed();
            }
        });
        Ok((code, until))
    }

    pub fn cancel_code(self: &Arc<Self>) {
        *held(&self.code) = None;
        self.update();
    }

    /// The code showing, and until when.
    pub fn code(&self) -> Option<(String, i64)> {
        held(&self.code).as_ref().filter(|c| now_ms() < c.until).map(|c| (c.code.clone(), c.until))
    }

    /// 0 when the server isn't running.
    pub fn port(&self) -> u16 {
        held(&self.running).as_ref().map_or(0, |r| r.port)
    }

    /// Runs the server when a device is paired or a code is showing, and stops it when neither.
    fn update(self: &Arc<Self>) {
        // Decided under the lock it acts under, so two calls at once can't stop a server one wants.
        let mut running = held(&self.running);
        let wanted = self.desktop.enabled() && (self.code().is_some() || self.list().is_ok_and(|d| !d.is_empty()));
        if wanted && running.is_none() {
            *running = self.listen();
        } else if !wanted {
            if let Some(r) = running.take() {
                r.stop.store(true, Ordering::SeqCst);
                if let Some(m) = r.mdns {
                    let _ = m.shutdown();
                }
            }
        }
    }

    fn listen(self: &Arc<Self>) -> Option<Running> {
        let server = if self.quiet {
            tiny_http::Server::http(("127.0.0.1", 0)).ok()?
        } else {
            // One stopped a moment ago lets go of the port within its next wait.
            let mut s = tiny_http::Server::http(("0.0.0.0", PORT));
            for _ in 0..5 {
                if s.is_ok() {
                    break;
                }
                std::thread::sleep(Duration::from_millis(100));
                s = tiny_http::Server::http(("0.0.0.0", PORT));
            }
            s.or_else(|_| tiny_http::Server::http(("0.0.0.0", 0))).ok()?
        };
        let port = server.server_addr().to_ip().map_or(0, |a| a.port());
        let stop = Arc::new(AtomicBool::new(false));
        let (stopped, me) = (stop.clone(), self.clone());
        std::thread::spawn(move || {
            while !stopped.load(Ordering::SeqCst) {
                if let Ok(Some(req)) = server.recv_timeout(Duration::from_millis(100)) {
                    // Each on its own thread: a phone that falls asleep part-way holds up nothing.
                    let me = me.clone();
                    std::thread::spawn(move || me.handle(req));
                }
            }
        });
        let mdns = if self.quiet { None } else { announce(port, &self.desktop.name()) };
        Some(Running { port, stop, mdns })
    }

    fn handle(self: &Arc<Self>, mut req: tiny_http::Request) {
        if !req.remote_addr().is_some_and(|a| local_network(a.ip())) {
            return error(req, 403, "Only devices on the same network can sync.");
        }
        let url = req.url().to_string();
        match (req.method().clone(), url.as_str()) {
            // Nothing secret: the app, and the computer's name.
            (tiny_http::Method::Get, "/hello") => {
                respond(req, 200, &json!({ "app": "brainstead", "v": VERSION, "name": self.desktop.name() }))
            }
            (tiny_http::Method::Post, "/pair/start") => {
                let msg = body(&mut req, SMALL).and_then(|b| b["msg"].as_str().map(str::to_string));
                match msg.ok_or((400, "bad request")).and_then(|m| self.pair_start(&m)) {
                    Ok(v) => respond(req, 200, &v),
                    Err((s, m)) => error(req, s, m),
                }
            }
            (tiny_http::Method::Post, "/pair/finish") => match body(&mut req, SMALL) {
                Some(b) => match self.pair_finish(&b) {
                    Ok(v) => respond(req, 200, &v),
                    Err((s, m)) => error(req, s, &m),
                },
                None => error(req, 400, "bad request"),
            },
            (tiny_http::Method::Post, path @ ("/hello" | "/act" | "/list" | "/files")) => self.sealed(req, path),
            _ => error(req, 404, "not found"),
        }
    }

    fn pair_start(&self, msg: &str) -> Result<Value, (u16, &'static str)> {
        let mut code = held(&self.code);
        let c = code.as_mut().filter(|c| now_ms() < c.until).ok_or((403, WRONG_CODE))?;
        let (ours, shared) = crypto::computer_answer(&c.code, msg).map_err(|_| (400, "bad request"))?;
        let session = random_hex(16).map_err(|_| (500, "This computer couldn't pair."))?;
        // A few begun at once at most; the oldest go.
        c.sessions.retain(|_, (_, t)| now_ms() < *t);
        if c.sessions.len() >= 4 {
            if let Some(k) = c.sessions.iter().min_by_key(|(_, (_, t))| *t).map(|(k, _)| k.clone()) {
                c.sessions.remove(&k);
            }
        }
        c.sessions.insert(session.clone(), (shared, now_ms() + 60_000));
        Ok(json!({ "session": session, "msg": ours }))
    }

    fn pair_finish(self: &Arc<Self>, b: &Value) -> Result<Value, (u16, String)> {
        let text = |k: &str| b[k].as_str().unwrap_or_default();
        // The proof is checked, and the code used up or a wrong try counted, under one lock.
        let shared = {
            let mut code = held(&self.code);
            let begun = code.as_mut().filter(|c| now_ms() < c.until).and_then(|c| c.sessions.remove(text("session")));
            let ok = begun.map(|(s, _)| s).filter(|s| s.check_phone(text("proof")));
            let spent = ok.is_some()
                || code.as_mut().is_some_and(|c| {
                    c.tries += 1;
                    c.tries >= MAX_TRIES
                });
            if spent {
                *code = None;
            }
            ok
        };
        let Some(shared) = shared else {
            // Slows guessing.
            std::thread::sleep(Duration::from_secs(1));
            self.update();
            self.desktop.changed();
            return Err((403, WRONG_CODE.into()));
        };
        let fail = |e: String| (500, format!("This computer couldn't pair: {e}"));
        let id = random_hex(8).map_err(fail)?;
        let name: String = text("name").chars().filter(|c| !c.is_control()).take(60).collect();
        let d = Device { id: id.clone(), name, key: crypto::hex(&shared.key), paired: now_ms(), seen: 0, ctr: 0, synced: 0 };
        self.with_devices(|ds| {
            ds.push(d);
            ((), true)
        })
        .map_err(fail)?;
        self.desktop.changed();
        Ok(json!({ "id": id, "name": self.desktop.name(), "proof": shared.computer_proof() }))
    }

    /// An encrypted request from a paired device: which one is known before its body is read.
    fn sealed(&self, mut req: tiny_http::Request, path: &str) {
        #[derive(Deserialize)]
        struct Inner {
            ctr: u64,
            #[serde(default)]
            body: Value,
        }
        let id = req.headers().iter().find(|h| h.field.equiv(DEVICE_HEADER)).map(|h| h.value.as_str().to_string()).unwrap_or_default();
        let key = match self.with_devices(|ds| (ds.iter().find(|d| d.id == id).and_then(Device::key), false)) {
            Ok(Some(k)) => k,
            Ok(None) => return error(req, 401, NOT_PAIRED),
            Err(e) => return error(req, 500, &e),
        };
        let Some(text) = text(&mut req, if path == "/hello" { SMALL } else { BIG }) else {
            return error(req, 413, "too large");
        };
        let inner = crypto::open(&key, &crypto::request_aad(&id, path), &text).ok().and_then(|p| serde_json::from_slice::<Inner>(&p).ok());
        let Some(inner) = inner else { return error(req, 401, NOT_PAIRED) };
        let fresh = self.with_devices(|ds| match ds.iter_mut().find(|d| d.id == id) {
            Some(d) if inner.ctr > d.ctr => {
                (d.ctr, d.seen) = (inner.ctr, now_ms());
                (true, true)
            }
            _ => (false, false),
        });
        match fresh {
            Ok(true) => {}
            Ok(false) => return error(req, 409, "That request was sent before."),
            Err(e) => return error(req, 500, &e),
        }
        // A failure is sealed too: its words may name a note.
        let out = match self.answer(&id, path, inner.body) {
            Ok(v) => json!({ "ok": v }),
            Err(e) => json!({ "error": e }),
        };
        match crypto::seal(&key, &crypto::reply_aad(&id, path, inner.ctr), out.to_string().as_bytes()) {
            Ok(s) => respond_text(req, 200, s),
            Err(e) => error(req, 500, &e),
        }
    }

    /// The vault, what waits in its Inbox, and which files go.
    fn going(&self) -> Result<(PathBuf, Vec<Capture>, Goes), String> {
        let (root, captures) = (self.desktop.root()?, self.desktop.captures());
        let goes = Goes::new(&root, self.desktop.sources(), self.desktop.excluded(), &captures);
        Ok((root, captures, goes))
    }

    fn answer(&self, id: &str, path: &str, b: Value) -> Result<Value, String> {
        match path {
            "/hello" => {
                if b["done"] == true {
                    self.with_devices(|ds| {
                        ds.iter_mut().filter(|d| d.id == id).for_each(|d| d.synced = now_ms());
                        ((), true)
                    })?;
                    self.desktop.changed();
                }
                let mark = match b["mark"] == true {
                    true => {
                        let (root, captures, goes) = self.going()?;
                        Some(files::mark(&root, &goes, &captures)?)
                    }
                    false => None,
                };
                Ok(json!({ "name": self.desktop.name(), "v": VERSION, "mark": mark }))
            }
            "/act" => {
                let list: Vec<Action> = serde_json::from_value(b).map_err(|_| OLDER.to_string())?;
                Ok(json!(self.act(id, &list)?))
            }
            "/list" => {
                let (root, captures, goes) = self.going()?;
                // Before the files are read: one changed meanwhile isn't in it.
                let mark = files::mark(&root, &goes, &captures)?;
                let l = files::list(&root, &goes, &self.hashes)?;
                let vault = crypto::hex(&sha2::Sha256::digest(root.to_string_lossy().as_bytes())[..8]);
                Ok(
                    json!({ "vault": vault, "files": l.files, "unread": l.unread, "elsewhere": l.elsewhere, "captures": captures, "mark": mark }),
                )
            }
            _ => {
                let wants: Vec<Want> = serde_json::from_value(b).map_err(|_| OLDER.to_string())?;
                let (root, _, goes) = self.going()?;
                Ok(json!(files::pieces(&root, &goes, &wants)?))
            }
        }
    }

    /// Does a device's actions in order, each once: one it has sent before gets its first answer.
    /// Each is recorded as it's done, so a failure part-way loses nothing.
    fn act(&self, device: &str, list: &[Action]) -> Result<Vec<Received>, String> {
        let _held = held(&self.acting);
        let file = self.data.join("sync-done.json");
        let mut done: Ledger = read_json(&file)?;
        let mut out = Vec::new();
        for a in list {
            let key = format!("{device}/{}", a.id);
            if let Some(r) = done.0.get(&key) {
                out.push(r.clone());
                continue;
            }
            // Those done so far are answered for; the phone sends the rest again.
            let r = match self.desktop.apply(device, a) {
                Ok(r) => r,
                Err(e) if out.is_empty() => return Err(e),
                Err(_) => break,
            };
            done.0.insert(key, r.clone());
            if done.0.len() > REMEMBERED {
                if let Some(k) = done.0.iter().min_by_key(|(_, r)| r.at).map(|(k, _)| k.clone()) {
                    done.0.remove(&k);
                }
            }
            write_json(&file, &done)?;
            out.push(r);
        }
        Ok(out)
    }
}

const WRONG_CODE: &str = "That code isn't the one shown on the computer, or it has expired.";
const NOT_PAIRED: &str = "not paired";
const OLDER: &str = "Brainstead on this device and on the computer are different versions. Update both.";

fn random_hex(n: usize) -> Result<String, String> {
    crypto::random(n).map(|b| crypto::hex(&b))
}

fn announce(port: u16, name: &str) -> Option<mdns_sd::ServiceDaemon> {
    let d = mdns_sd::ServiceDaemon::new().ok()?;
    // IPv4 only, as the server is.
    let _ = d.disable_interface(mdns_sd::IfKind::IPv6);
    let host = format!("brainstead-{}.local.", random_hex(4).ok()?);
    // Its address too: Android may be told only an IPv6 one, which can't be connected to.
    let (ip, v) = (local_ip(), VERSION.to_string());
    let props = [("app", "brainstead"), ("v", v.as_str()), ("ip", ip.as_str())];
    let info = mdns_sd::ServiceInfo::new(SERVICE, name, &host, "", port, &props[..]).ok()?;
    d.register(info.enable_addr_auto()).ok()?;
    Some(d)
}

fn respond_text(req: tiny_http::Request, status: u16, body: String) {
    let h = tiny_http::Header::from_bytes(&b"Content-Type"[..], &b"application/json"[..]).expect("a plain header");
    let _ = req.respond(tiny_http::Response::from_string(body).with_status_code(status).with_header(h));
}

fn respond(req: tiny_http::Request, status: u16, body: &Value) {
    respond_text(req, status, body.to_string());
}

fn error(req: tiny_http::Request, status: u16, message: &str) {
    respond(req, status, &json!({ "error": message }));
}

/// The body, if its stated length is within `max` (checked before anything is read).
fn text(req: &mut tiny_http::Request, max: usize) -> Option<String> {
    if req.body_length().is_some_and(|n| n > max) {
        return None;
    }
    let mut s = String::new();
    req.as_reader().take(max as u64 + 1).read_to_string(&mut s).ok()?;
    (s.len() <= max).then_some(s)
}

fn body(req: &mut tiny_http::Request, max: usize) -> Option<Value> {
    text(req, max).and_then(|t| serde_json::from_str(&t).ok())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_the_local_network() {
        for a in ["192.168.1.5", "10.0.0.2", "172.16.4.1", "127.0.0.1", "169.254.1.1", "fe80::1", "fd00::1", "::1", "::ffff:192.168.1.5"] {
            assert!(local_network(a.parse().unwrap()), "{a}");
        }
        for a in ["8.8.8.8", "100.64.0.1", "2001:db8::1", "::ffff:8.8.8.8"] {
            assert!(!local_network(a.parse().unwrap()), "{a}");
        }
    }
}
