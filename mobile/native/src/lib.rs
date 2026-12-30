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

    /// The folder's files can be read only while the device is unlocked, and aren't backed up.
    pub fn protect(&self, path: &str) -> Result<(), String> {
        self.run::<serde_json::Value>("protect", serde_json::json!({ "path": path }))
            .map(|_| ())
    }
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
