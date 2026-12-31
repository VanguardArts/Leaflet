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

mod archive;
mod bridge;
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
        .plugin(tauri_plugin_notification::init())
        .manage(std::sync::Arc::new(bridge::Bridge::default()))
        .manage(archive::PageText::default())
        .invoke_handler(tauri::generate_handler![
            net::fetch_page,
            net::check_links,
            storage::load_library,
            storage::save_library,
            storage::list_backups,
            storage::read_backup,
            storage::data_dir,
            archive::save_page,
            archive::read_page,
            archive::save_exact,
            archive::read_exact,
            archive::missing_pages,
            archive::prune_assets,
            archive::search_pages,
            archive::fetch_images,
            archive::fetch_styles,
            archive::add_file,
            archive::read_file,
            archive::file_path,
            archive::sync_write,
            archive::sync_read,
            archive::sync_assets,
            archive::load_sync_state,
            archive::save_sync_state,
            bridge::bridge_start,
            bridge::bridge_stop,
            bridge::bridge_reply,
            bridge::bridge_connections,
            bridge::bridge_create_token,
            bridge::bridge_disconnect,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Leaflet");
}
