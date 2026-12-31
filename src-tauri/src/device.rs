// Leaflet — what the Android app needs from the system: the picked sync
// folder, links shared from other apps, and files opened in other apps.
// The other half is DevicePlugin.kt.

use crate::folder::Entry;
use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::path::Path;
use tauri::plugin::{Builder, PluginHandle, TauriPlugin};
use tauri::{AppHandle, Manager, Wry};

#[derive(Clone)]
pub struct Device(PluginHandle<Wry>);

#[derive(Deserialize)]
struct Listing {
    files: Vec<Listed>,
}

#[derive(Deserialize)]
struct Listed {
    name: String,
    modified: i64,
    size: i64,
}

#[derive(Serialize, Deserialize)]
pub struct Picked {
    uri: Option<String>,
    name: Option<String>,
}

#[derive(Serialize, Deserialize)]
pub struct Shared {
    text: Option<String>,
    title: Option<String>,
}

#[derive(Deserialize)]
struct Named {
    name: String,
}

pub fn init() -> TauriPlugin<Wry> {
    Builder::new("device")
        .setup(|app, api| {
            let handle = api.register_android_plugin("com.vanguardarts.leaflet", "DevicePlugin")?;
            app.manage(Device(handle));
            Ok(())
        })
        .build()
}

impl Device {
    pub fn of(app: &AppHandle) -> Self {
        app.state::<Device>().inner().clone()
    }

    fn call<T: DeserializeOwned>(&self, command: &str, args: Value) -> Result<T, String> {
        self.0
            .run_mobile_plugin(command, args)
            .map_err(|e| e.to_string())
    }

    pub fn list(&self, tree: &str, sub: &str) -> Result<Vec<Entry>, String> {
        let listing: Listing = self.call("list", json!({ "tree": tree, "sub": sub }))?;
        Ok(listing
            .files
            .into_iter()
            .map(|f| Entry {
                stamp: format!("{}-{}", f.modified, f.size),
                name: f.name,
            })
            .collect())
    }

    pub fn fetch(&self, tree: &str, sub: &str, name: &str, to: &Path) -> Result<(), String> {
        let args = json!({ "tree": tree, "sub": sub, "name": name, "path": to });
        self.call::<Value>("fetch", args).map(|_| ())
    }

    pub fn store(&self, tree: &str, sub: &str, name: &str, from: &Path) -> Result<(), String> {
        let args = json!({ "tree": tree, "sub": sub, "name": name, "path": from });
        self.call::<Value>("store", args).map(|_| ())
    }

    pub fn document_name(&self, uri: &str) -> Result<String, String> {
        Ok(self
            .call::<Named>("documentName", json!({ "uri": uri }))?
            .name)
    }

    pub fn copy_document(&self, uri: &str, to: &Path, max: u64) -> Result<(), String> {
        let args = json!({ "uri": uri, "path": to, "max": max });
        self.call::<Value>("copyDocument", args).map(|_| ())
    }
}

/// Let the user choose the folder to sync with.
#[tauri::command]
pub async fn pick_folder(app: AppHandle) -> Result<Picked, String> {
    Device::of(&app)
        .0
        .run_mobile_plugin_async("pickFolder", ())
        .await
        .map_err(|e| e.to_string())
}

/// The link another app shared with Leaflet, once.
#[tauri::command]
pub async fn take_shared(app: AppHandle) -> Result<Shared, String> {
    Device::of(&app).call("takeShared", json!({}))
}

/// Open a stored file in the app the user prefers for it.
#[tauri::command]
pub async fn open_file(app: AppHandle, name: String) -> Result<(), String> {
    let path = crate::archive::file_path(app.clone(), name)?;
    Device::of(&app)
        .call::<Value>("openFile", json!({ "path": path }))
        .map(|_| ())
}

/// Color the area behind the status and navigation bars.
#[tauri::command]
pub async fn set_bars(app: AppHandle, color: String, dark: bool) -> Result<(), String> {
    Device::of(&app)
        .call::<Value>("setBars", json!({ "color": color, "dark": dark }))
        .map(|_| ())
}

/// Go back to the app before Leaflet, which stays open behind it.
#[tauri::command]
pub async fn leave(app: AppHandle) -> Result<(), String> {
    Device::of(&app)
        .call::<Value>("leave", json!({}))
        .map(|_| ())
}
