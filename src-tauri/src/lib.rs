// Leaflet — Tauri application entry point.
//
// Hosts the Leaflet web UI, wires the native dialog / filesystem / opener
// plugins, and provides a few native commands the webview can't do itself:
//
//   * `fetch_page`   — download a page (no CORS limits) so the UI can extract
//                      its title, description, cover image and favicon.
//   * `check_links`  — concurrently probe many URLs for the broken-link finder.
//   * `load_library` / `save_library` — crash-safe storage of the full library
//                      (JSON) in the app-data directory, with daily rotating
//                      backups. This lifts the ~5 MB localStorage ceiling.

mod net;
mod storage;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_opener::init())
        // Signed in-app updates; see `plugins.updater` in tauri.conf.json.
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .invoke_handler(tauri::generate_handler![
            net::fetch_page,
            net::check_links,
            storage::load_library,
            storage::save_library,
            storage::list_backups,
            storage::read_backup,
            storage::data_dir,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Leaflet");
}
