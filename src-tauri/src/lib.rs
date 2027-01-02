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
#[cfg(desktop)]
mod bridge;
#[cfg(target_os = "android")]
mod device;
mod folder;
mod net;
mod storage;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_notification::init())
        .manage(archive::PageText::default());

    // Phones have no browser extension to serve. Their updates are in device.rs.
    #[cfg(desktop)]
    let builder = builder
        // Signed in-app updates; see `plugins.updater` in tauri.conf.json.
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .manage(std::sync::Arc::new(bridge::Bridge::default()));
    #[cfg(target_os = "android")]
    let builder = builder.plugin(device::init());

    builder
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
            archive::fetch_file,
            archive::add_file,
            #[cfg(desktop)]
            archive::export_files,
            archive::read_file,
            archive::file_path,
            archive::sync_write,
            archive::sync_read,
            archive::sync_assets,
            archive::load_sync_state,
            archive::save_sync_state,
            #[cfg(desktop)]
            storage::write_backup,
            #[cfg(desktop)]
            bridge::bridge_start,
            #[cfg(desktop)]
            bridge::bridge_stop,
            #[cfg(desktop)]
            bridge::bridge_reply,
            #[cfg(desktop)]
            bridge::bridge_connections,
            #[cfg(desktop)]
            bridge::bridge_create_token,
            #[cfg(desktop)]
            bridge::bridge_disconnect,
            #[cfg(target_os = "android")]
            device::pick_folder,
            #[cfg(target_os = "android")]
            device::take_shared,
            #[cfg(target_os = "android")]
            device::open_file,
            #[cfg(target_os = "android")]
            device::set_bars,
            #[cfg(target_os = "android")]
            device::leave,
            #[cfg(target_os = "android")]
            device::download_update,
            #[cfg(target_os = "android")]
            device::install_update,
            #[cfg(target_os = "android")]
            device::update_options,
            #[cfg(target_os = "android")]
            device::allow_updates,
            #[cfg(target_os = "android")]
            device::schedule_update,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Leaflet");
}
