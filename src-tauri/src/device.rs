// Leaflet — what the Android app needs from the system: the picked sync
// folder, links shared from other apps, and files opened in other apps.
// The other half is DevicePlugin.kt.

use crate::folder::Entry;
use futures::StreamExt;
use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::io::Write;
use std::path::{Path, PathBuf};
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
    #[serde(default)]
    files: Vec<String>,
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
            remove_updates(app, &own_version(app));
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

fn numbers(version: &str) -> Option<[u64; 3]> {
    let mut parts = version.split('.').map(|p| p.parse().ok());
    let found = [parts.next()??, parts.next()??, parts.next()??];
    parts.next().is_none().then_some(found)
}

fn own_version(app: &AppHandle) -> String {
    let v = &app.package_info().version;
    format!("{}.{}.{}", v.major, v.minor, v.patch)
}

fn update_file(app: &AppHandle, version: &str) -> Result<PathBuf, String> {
    numbers(version).ok_or("invalid version")?;
    let dir = app.path().app_cache_dir().map_err(|e| e.to_string())?;
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir.join(format!("update-{version}.apk")))
}

/// Remove downloads of `version` and older, and unfinished ones. Android
/// closes the app during an update, which leaves the file.
fn remove_updates(app: &AppHandle, version: &str) {
    let Ok(dir) = app.path().app_cache_dir() else {
        return;
    };
    for entry in std::fs::read_dir(dir).into_iter().flatten().flatten() {
        let name = entry.file_name();
        let Some(rest) = name.to_str().and_then(|n| n.strip_prefix("update")) else {
            continue;
        };
        let found = rest
            .strip_prefix('-')
            .and_then(|r| r.strip_suffix(".apk"))
            .and_then(numbers);
        if found.is_none() || found <= numbers(version) {
            let _ = std::fs::remove_file(entry.path());
        }
    }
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
/// it has the signature of this app, so a wrong file can do no harm. Does
/// nothing if the file is already there.
#[tauri::command]
pub async fn download_update(
    app: AppHandle,
    version: String,
    progress: tauri::ipc::Channel<Progress>,
) -> Result<(), String> {
    let path = update_file(&app, &version)?;
    if path.exists() {
        return Ok(());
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
    let part = path.with_extension("part");
    let mut file = std::fs::File::create(&part).map_err(|e| e.to_string())?;
    let mut stream = resp.bytes_stream();
    while let Some(chunk) = stream.next().await {
        let chunk = chunk.map_err(|e| e.to_string())?;
        file.write_all(&chunk).map_err(|e| e.to_string())?;
        let _ = progress.send(Progress::Progress {
            chunk_length: chunk.len(),
        });
    }
    file.sync_all().map_err(|e| e.to_string())?;
    std::fs::rename(part, path).map_err(|e| e.to_string())
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateOptions {
    /// Android lets Leaflet update itself without asking each time.
    silent: bool,
    /// It would, once the user allows installs from Leaflet.
    must_ask: bool,
    /// The connection may cost money.
    metered: bool,
}

#[tauri::command]
pub async fn update_options(app: AppHandle) -> Result<UpdateOptions, String> {
    Device::of(&app).call("updateOptions", json!({}))
}

/// Ask the user to allow installs from Leaflet, on a page of Android.
#[tauri::command]
pub async fn allow_updates(app: AppHandle) -> Result<UpdateOptions, String> {
    Device::of(&app)
        .0
        .run_mobile_plugin_async("allowUpdates", ())
        .await
        .map_err(|e| e.to_string())
}

/// Let Android install a downloaded version while the phone is unused.
/// Without a version, take that back.
#[tauri::command]
pub async fn schedule_update(app: AppHandle, version: Option<String>) -> Result<(), String> {
    let path = match version {
        Some(v) => update_file(&app, &v)?,
        None => PathBuf::new(),
    };
    Device::of(&app)
        .call::<Value>("scheduleUpdate", json!({ "path": path }))
        .map(|_| ())
}

/// Hand the downloaded file to Android, which replaces the app and may ask
/// the user first. Returns only when that did not happen. `done` is shown as a
/// notification afterwards.
#[tauri::command]
pub async fn install_update(app: AppHandle, version: String, done: String) -> Result<(), String> {
    let path = update_file(&app, &version)?;
    // The file stays for another try; the next start removes it.
    Device::of(&app)
        .0
        .run_mobile_plugin_async::<Value>("installUpdate", json!({ "path": path, "done": done }))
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
