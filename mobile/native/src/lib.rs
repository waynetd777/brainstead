// Copyright © 2026 Wayne Davies. Free software under the GNU General Public License, version 3 or later.
// See LICENSE for the full text.
// SPDX-License-Identifier: GPL-3.0-or-later

//! What the mobile app needs from iOS (Swift, in `ios/`) and Android (Kotlin, in `android/`). Called by
//! the app's own commands, never by a page. In a build for the computer, used for development, the
//! secrets are in a file and nothing is found.

use serde::{Deserialize, Serialize};
use tauri::plugin::{Builder, TauriPlugin};
use tauri::{Manager, Runtime};

#[cfg(target_os = "ios")]
tauri::ios_plugin_binding!(init_plugin_brainstead_native);

/// A computer with Brainstead open on this network.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Found {
    pub name: String,
    pub host: String,
    pub port: u16,
}

#[cfg(mobile)]
#[derive(Deserialize)]
struct List {
    list: Vec<Found>,
}

#[cfg(mobile)]
#[derive(Deserialize)]
struct SharedList {
    list: Vec<Shared>,
}

#[cfg(mobile)]
#[derive(Deserialize)]
struct Text {
    value: Option<String>,
}

#[cfg(mobile)]
pub struct Native<R: Runtime>(tauri::plugin::PluginHandle<R>);

#[cfg(mobile)]
impl<R: Runtime> Native<R> {
    fn run<T: serde::de::DeserializeOwned>(
        &self,
        what: &str,
        args: serde_json::Value,
    ) -> Result<T, String> {
        self.0
            .run_mobile_plugin(what, args)
            .map_err(|e| e.to_string())
    }

    /// Looks for a few seconds. `ask` lets the system ask for permission to use the network first;
    /// without it, nothing is found until that's been given.
    pub fn discover(&self, ask: bool) -> Result<Vec<Found>, String> {
        self.run::<List>("discover", serde_json::json!({ "ask": ask }))
            .map(|l| l.list)
    }

    /// What people call this device.
    pub fn device_name(&self) -> Result<String, String> {
        Ok(self
            .run::<Text>("deviceName", serde_json::json!({}))?
            .value
            .unwrap_or_default())
    }

    /// The pairing, from the Keychain or the Keystore. It never leaves this device, in a backup or
    /// otherwise.
    pub fn secret(&self) -> Result<Option<String>, String> {
        Ok(self.run::<Text>("secretGet", serde_json::json!({}))?.value)
    }

    /// None takes it away.
    pub fn set_secret(&self, value: Option<&str>) -> Result<(), String> {
        self.run::<serde_json::Value>("secretSet", serde_json::json!({ "value": value }))
            .map(|_| ())
    }

    /// Prints a page to a PDF, in a file of the app's own. Answers where; the caller deletes it.
    pub fn pdf(&self, html: &str, title: &str, landscape: bool) -> Result<String, String> {
        let args = serde_json::json!({ "html": html, "title": title, "landscape": landscape });
        self.run::<Text>("pdf", args)?
            .value
            .ok_or_else(|| "The PDF couldn't be made.".into())
    }

    /// Offers the file at `path` to other apps.
    pub fn share(&self, path: &str, mime: &str) -> Result<(), String> {
        self.run::<serde_json::Value>("share", serde_json::json!({ "path": path, "mime": mime }))
            .map(|_| ())
    }

    /// Copies the file at `path` into Downloads.
    pub fn save(&self, path: &str, mime: &str) -> Result<(), String> {
        self.run::<serde_json::Value>("save", serde_json::json!({ "path": path, "mime": mime }))
            .map(|_| ())
    }

    /// Whether the app's lock is on (None: never set), and what it asks for.
    pub fn lock(&self) -> Result<Lock, String> {
        self.run("lockGet", serde_json::json!({}))
    }

    /// `ask`: only once the user has passed it.
    pub fn set_lock(&self, on: bool, ask: bool) -> Result<Lock, String> {
        self.run("lockSet", serde_json::json!({ "on": on, "ask": ask }))
    }

    /// What's been shared from other apps and not yet taken.
    pub fn shared_take(&self) -> Result<Vec<Shared>, String> {
        self.run::<SharedList>("sharedTake", serde_json::json!({}))
            .map(|l| l.list)
    }

    /// It's in the Inbox: not to be given again.
    pub fn shared_done(&self, id: &str) -> Result<(), String> {
        self.run::<serde_json::Value>("sharedDone", serde_json::json!({ "id": id }))
            .map(|_| ())
    }

    /// The small tap felt when something's done.
    pub fn tap(&self) -> Result<(), String> {
        self.run::<serde_json::Value>("tap", serde_json::json!({}))
            .map(|_| ())
    }

    /// The folder's files can be read only while the device is unlocked, and aren't backed up.
    pub fn protect(&self, path: &str) -> Result<(), String> {
        self.run::<serde_json::Value>("protect", serde_json::json!({ "path": path }))
            .map(|_| ())
    }
}

/// Something shared from another app.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct Shared {
    pub text: String,
    /// The page's or message's name, when that isn't in the text already.
    pub title: Option<String>,
    /// iOS only, where the share sheet's own panel asked: "task" or "thought", when, and what
    /// `shared_done` takes.
    pub kind: Option<String>,
    pub at: Option<i64>,
    pub id: Option<String>,
}

/// The app's lock.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct Lock {
    pub on: Option<bool>,
    /// "Face ID", "passcode", "fingerprint or PIN"; None when the device has none of them.
    pub by: Option<String>,
}

#[cfg(desktop)]
pub struct Native<R: Runtime>(tauri::AppHandle<R>);

#[cfg(desktop)]
impl<R: Runtime> Native<R> {
    fn file(&self) -> Result<std::path::PathBuf, String> {
        self.0
            .path()
            .app_data_dir()
            .map(|d| d.join("secret.json"))
            .map_err(|e| e.to_string())
    }
    pub fn discover(&self, _ask: bool) -> Result<Vec<Found>, String> {
        Ok(vec![])
    }
    pub fn device_name(&self) -> Result<String, String> {
        Ok("Development build".into())
    }
    pub fn secret(&self) -> Result<Option<String>, String> {
        Ok(std::fs::read_to_string(self.file()?).ok())
    }
    pub fn set_secret(&self, value: Option<&str>) -> Result<(), String> {
        match value {
            Some(v) => std::fs::write(self.file()?, v).map_err(|e| e.to_string()),
            None => {
                let _ = std::fs::remove_file(self.file()?);
                Ok(())
            }
        }
    }
    pub fn pdf(&self, _html: &str, _title: &str, _landscape: bool) -> Result<String, String> {
        Err("Only on a phone or tablet.".into())
    }
    pub fn share(&self, _path: &str, _mime: &str) -> Result<(), String> {
        Err("Only on a phone or tablet.".into())
    }
    pub fn save(&self, _path: &str, _mime: &str) -> Result<(), String> {
        Err("Only on a phone or tablet.".into())
    }
    pub fn lock(&self) -> Result<Lock, String> {
        Ok(Lock::default())
    }
    pub fn set_lock(&self, _on: bool, _ask: bool) -> Result<Lock, String> {
        Ok(Lock::default())
    }
    pub fn tap(&self) -> Result<(), String> {
        Ok(())
    }
    pub fn shared_take(&self) -> Result<Vec<Shared>, String> {
        Ok(Vec::new())
    }
    pub fn shared_done(&self, _id: &str) -> Result<(), String> {
        Ok(())
    }
    pub fn protect(&self, _path: &str) -> Result<(), String> {
        Ok(())
    }
}

pub fn init<R: Runtime>() -> TauriPlugin<R> {
    Builder::new("brainstead-native")
        .setup(|app, api| {
            #[cfg(target_os = "ios")]
            app.manage(Native(
                api.register_ios_plugin(init_plugin_brainstead_native)?,
            ));
            #[cfg(target_os = "android")]
            app.manage(Native(api.register_android_plugin(
                "com.wayned.brainstead.plugin",
                "BrainsteadNativePlugin",
            )?));
            #[cfg(desktop)]
            {
                let _ = api;
                app.manage(Native(app.clone()));
            }
            Ok(())
        })
        .build()
}
