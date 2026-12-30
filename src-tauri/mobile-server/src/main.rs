// Copyright © 2026 Wayne Davies. Free software under the GNU General Public License, version 3 or later.
// See LICENSE for the full text.
// SPDX-License-Identifier: GPL-3.0-or-later

//! `make mobile` runs this beside Vite (tools/mobile.py). It answers only on this computer.
//!
//!     brainstead-mobile-server [--vault <folder>] [--sources] [--port 1451]
//!     brainstead-mobile-server --clean

use std::io::Read;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};

use brainstead_mobile_server::{copies, data_dir, Lab, Options};
use percent_encoding::percent_decode_str;
use serde_json::{json, Value};
use tiny_http::{Header, Method, Request, Response, Server};

/// Far more than any capture; a longer body is refused.
const MOST: u64 = 1024 * 1024;

fn header(name: &str, value: &str) -> Header {
    Header::from_bytes(name, value).expect("a fixed header")
}

fn said<'a>(r: &'a Request, name: &'static str) -> Option<&'a str> {
    r.headers().iter().find(|h| h.field.equiv(name)).map(|h| h.value.as_str())
}

/// Only the prototype's own pages: a request by another name for this computer (DNS rebinding), or
/// from another site's page, is refused.
fn ours(r: &Request, port: u16) -> bool {
    let host = said(r, "Host").unwrap_or_default();
    let named = host == format!("127.0.0.1:{port}") || host == format!("localhost:{port}");
    // A page elsewhere can't set this header without asking first, and is never told yes.
    let asked = *r.method() == Method::Get || said(r, "X-Brainstead-Mobile").is_some();
    named && asked && !matches!(said(r, "Sec-Fetch-Site"), Some("cross-site" | "same-site"))
}

fn kind(path: &str) -> &'static str {
    match path.rsplit('.').next().unwrap_or_default().to_ascii_lowercase().as_str() {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "avif" => "image/avif",
        "svg" => "image/svg+xml",
        _ => "application/octet-stream",
    }
}

fn answer(lab: &Mutex<Lab>, mut r: Request, port: u16) {
    if !ours(&r, port) {
        let _ = r.respond(Response::from_string("Not from here.").with_status_code(403));
        return;
    }
    let url = r.url().to_string();
    if *r.method() == Method::Get {
        let rel =
            url.strip_prefix("/api/file/").map(|p| percent_decode_str(p.split('?').next().unwrap_or(p)).decode_utf8_lossy().into_owned());
        let found = rel.and_then(|rel| lab.lock().unwrap_or_else(|e| e.into_inner()).file(&rel).map(|p| (kind(&rel), p)));
        let _ = match found.and_then(|(k, p)| std::fs::read(p).ok().map(|b| (k, b))) {
            Some((k, b)) => r.respond(
                Response::from_data(b)
                    .with_header(header("Content-Type", k))
                    .with_header(header("X-Content-Type-Options", "nosniff"))
                    // A script inside an SVG opened on its own doesn't run.
                    .with_header(header("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; sandbox"))
                    .with_header(header("Cache-Control", "no-cache")),
            ),
            None => r.respond(Response::from_string("No such file.").with_status_code(404)),
        };
        return;
    }
    let mut body = Vec::new();
    let read = r.as_reader().take(MOST + 1).read_to_end(&mut body);
    let out = match (url.strip_prefix("/api/"), read) {
        (Some(cmd), Ok(n)) if n as u64 <= MOST && *r.method() == Method::Post => {
            let args = if body.is_empty() { Ok(json!({})) } else { serde_json::from_slice::<Value>(&body) };
            match args {
                Ok(a) => lab.lock().unwrap_or_else(|e| e.into_inner()).call(cmd, a),
                Err(e) => Err(json!({ "code": "invalid", "message": e.to_string() })),
            }
        }
        _ => Err(json!({ "code": "invalid", "message": "Not a request this server answers." })),
    };
    let (status, v) = match out {
        Ok(v) => (200, v),
        Err(v) => (400, v),
    };
    let _ = r.respond(
        Response::from_string(v.to_string())
            .with_status_code(status)
            .with_header(header("Content-Type", "application/json"))
            .with_header(header("Cache-Control", "no-store")),
    );
}

fn run() -> Result<(), String> {
    let mut args = std::env::args().skip(1);
    let (mut vault, mut sources, mut port, mut clean) = (None, false, 1451u16, false);
    while let Some(a) = args.next() {
        match a.as_str() {
            "--vault" => vault = Some(PathBuf::from(args.next().ok_or("--vault needs a folder.")?)),
            "--sources" => sources = true,
            "--port" => port = args.next().and_then(|p| p.parse().ok()).ok_or("--port needs a number.")?,
            "--clean" => clean = true,
            _ => return Err(format!("Not an option: {a}")),
        }
    }
    if clean {
        for fixture in [true, false] {
            let d = data_dir(fixture)?;
            if copies::clean(&d)? {
                println!("deleted {}", d.display());
            }
        }
        return Ok(());
    }
    let fixture = vault.is_none();
    let source = vault.unwrap_or_else(|| PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../tests/fixtures/vault"));
    // The port first: a second copy of this server mustn't touch the first one's files.
    let server = Arc::new(Server::http(("127.0.0.1", port)).map_err(|e| format!("Port {port}: {e}. Is the prototype already running?"))?);
    let lab = Arc::new(Mutex::new(Lab::open(Options { source, data: data_dir(fixture)?, sources: sources || fixture, fixture })?));
    println!("ready");
    let threads: Vec<_> = (0..4)
        .map(|_| {
            let (server, lab) = (server.clone(), lab.clone());
            std::thread::spawn(move || {
                while let Ok(r) = server.recv() {
                    answer(&lab, r, port);
                }
            })
        })
        .collect();
    for t in threads {
        let _ = t.join();
    }
    Ok(())
}

fn main() {
    if let Err(e) = run() {
        eprintln!("{e}");
        std::process::exit(1);
    }
}
