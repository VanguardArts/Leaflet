// Leaflet — what the Android app needs from the system: the picked sync
// folder, links shared from other apps, and files opened in other apps.
// The other half is DevicePlugin.kt.

use crate::folder::Entry;
use futures::StreamExt;
use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::io::Write;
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
            // Android closes the app during an update, which leaves the file.
            if let Ok(dir) = app.path().app_cache_dir() {
                let _ = std::fs::remove_file(dir.join("update.apk"));
            }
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

fn update_file(app: &AppHandle) -> Result<std::path::PathBuf, String> {
    let dir = app.path().app_cache_dir().map_err(|e| e.to_string())?;
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir.join("update.apk"))
}

/// The same events as the updater plugin sends on computers.
#[derive(Clone, Serialize)]
#[serde(tag = "event", content = "data")]
pub enum Progress {
    #[serde(rename_all = "camelCase")]
    Started { content_length: Option<u64> },
    #[serde(rename_all = "camelCase")]
    Progress { chunk_length: usize },
}

/// Download the app file of a release. Android refuses to install it unless
/// it has the signature of this app, so a wrong file can do no harm.
#[tauri::command]
pub async fn download_update(
    app: AppHandle,
    version: String,
    progress: tauri::ipc::Channel<Progress>,
) -> Result<(), String> {
    if version.is_empty() || !version.chars().all(|c| c.is_ascii_digit() || c == '.') {
        return Err("invalid version".into());
    }
    let url = format!("https://github.com/VanguardArts/Leaflet/releases/download/v{version}/Leaflet_{version}_android-arm64.apk");
    let resp = crate::net::client(900)?
        .get(url)
        .send()
        .await
        .and_then(|r| r.error_for_status())
        .map_err(|e| e.to_string())?;
    let _ = progress.send(Progress::Started {
        content_length: resp.content_length(),
    });
    let mut file = std::fs::File::create(update_file(&app)?).map_err(|e| e.to_string())?;
    let mut stream = resp.bytes_stream();
    while let Some(chunk) = stream.next().await {
        let chunk = chunk.map_err(|e| e.to_string())?;
        file.write_all(&chunk).map_err(|e| e.to_string())?;
        let _ = progress.send(Progress::Progress {
            chunk_length: chunk.len(),
        });
    }
    file.sync_all().map_err(|e| e.to_string())
}

/// Hand the downloaded file to Android, which asks the user and replaces the
/// app. Returns only when that did not happen.
#[tauri::command]
pub async fn install_update(app: AppHandle) -> Result<(), String> {
    let path = update_file(&app)?;
    // The file stays for another try; the next start removes it.
    Device::of(&app)
        .0
        .run_mobile_plugin_async::<Value>("installUpdate", json!({ "path": path }))
        .await
        .map(|_| ())
        .map_err(|e| e.to_string())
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
