// Leaflet — crash-safe library storage in the app-data directory.
//
//   <app data>/library.json              current library (atomic replace)
//   <app data>/backups/library-YYYY-MM-DD.json   one snapshot per day, newest 14 kept

use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Manager};

const LIBRARY_FILE: &str = "library.json";
const BACKUP_DIR: &str = "backups";
const KEEP_BACKUPS: usize = 14;

pub fn data_path(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    // Android's data folder also holds the system's and the WebView's files.
    // Files here can be handed to other apps; see file_paths.xml.
    #[cfg(target_os = "android")]
    let dir = dir.join("files/leaflet");
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir)
}

/// Civil date (YYYY-MM-DD, UTC) from a unix timestamp — Howard Hinnant's algorithm.
fn date_string(secs: u64) -> String {
    let z = (secs / 86_400) as i64 + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1_460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = yoe + era * 400 + if m <= 2 { 1 } else { 0 };
    format!("{y:04}-{m:02}-{d:02}")
}

pub fn atomic_write(path: &Path, contents: &str) -> Result<(), String> {
    let tmp = path.with_extension("json.tmp");
    {
        let mut f = fs::File::create(&tmp).map_err(|e| e.to_string())?;
        f.write_all(contents.as_bytes())
            .map_err(|e| e.to_string())?;
        f.sync_all().map_err(|e| e.to_string())?;
    }
    fs::rename(&tmp, path).map_err(|e| e.to_string())
}

/// Like `atomic_write`, readable by the current user only (where supported).
#[cfg(desktop)]
pub fn atomic_write_private(path: &Path, contents: &str) -> Result<(), String> {
    let tmp = path.with_extension("json.tmp");
    let _ = fs::remove_file(&tmp);
    let mut options = fs::OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let mut f = options.open(&tmp).map_err(|e| e.to_string())?;
    f.write_all(contents.as_bytes())
        .map_err(|e| e.to_string())?;
    drop(f);
    fs::rename(&tmp, path).map_err(|e| e.to_string())
}

pub fn now_secs() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

/// Return the stored library JSON, or None on first run.
#[tauri::command]
pub fn load_library(app: AppHandle) -> Result<Option<String>, String> {
    let path = data_path(&app)?.join(LIBRARY_FILE);
    if !path.exists() {
        return Ok(None);
    }
    fs::read_to_string(&path)
        .map(Some)
        .map_err(|e| e.to_string())
}

/// Persist the library JSON atomically, and take today's backup if missing.
#[tauri::command]
pub fn save_library(app: AppHandle, json: String) -> Result<(), String> {
    let dir = data_path(&app)?;
    atomic_write(&dir.join(LIBRARY_FILE), &json)?;

    let backups = dir.join(BACKUP_DIR);
    fs::create_dir_all(&backups).map_err(|e| e.to_string())?;
    let today = backups.join(format!("library-{}.json", date_string(now_secs())));
    if !today.exists() {
        atomic_write(&today, &json)?;
        let mut names = backup_names(&backups);
        while names.len() > KEEP_BACKUPS {
            let oldest = names.remove(0);
            let _ = fs::remove_file(backups.join(oldest));
        }
    }
    Ok(())
}

fn backup_names(dir: &Path) -> Vec<String> {
    dated_names(dir, "library-")
}

/// Files called `<prefix>YYYY-MM-DD.json`, oldest first. Nothing else matches,
/// so a backup folder can hold the user's own files too.
fn dated_names(dir: &Path, prefix: &str) -> Vec<String> {
    let mut names: Vec<String> = fs::read_dir(dir)
        .map(|rd| {
            rd.filter_map(|e| e.ok())
                .filter_map(|e| e.file_name().into_string().ok())
                .filter(|n| {
                    n.strip_prefix(prefix)
                        .and_then(|r| r.strip_suffix(".json"))
                        .is_some_and(is_date)
                })
                .collect()
        })
        .unwrap_or_default();
    names.sort();
    names
}

fn is_date(s: &str) -> bool {
    s.len() == 10
        && s.bytes().enumerate().all(|(i, b)| match i {
            4 | 7 => b == b'-',
            _ => b.is_ascii_digit(),
        })
}

/// Copy the library into a folder the user picked, one file a day, newest 30
/// kept. A folder that is missing (an unplugged drive) is never created.
#[cfg(desktop)]
#[tauri::command(async)]
pub fn write_backup(folder: String, json: String) -> Result<(), String> {
    write_dated(Path::new(&folder), &json, &date_string(now_secs()))
}

#[cfg(desktop)]
fn write_dated(dir: &Path, json: &str, day: &str) -> Result<(), String> {
    const PREFIX: &str = "leaflet-backup-";
    if !dir.is_dir() {
        return Err("The folder can't be found. Is the drive connected?".into());
    }
    atomic_write(&dir.join(format!("{PREFIX}{day}.json")), json)?;
    let names = dated_names(dir, PREFIX);
    for old in names.iter().take(names.len().saturating_sub(30)) {
        let _ = fs::remove_file(dir.join(old));
    }
    Ok(())
}

/// Backup file names, oldest first.
#[tauri::command]
pub fn list_backups(app: AppHandle) -> Result<Vec<String>, String> {
    Ok(backup_names(&data_path(&app)?.join(BACKUP_DIR)))
}

#[tauri::command]
pub fn read_backup(app: AppHandle, name: String) -> Result<String, String> {
    if name.contains('/') || name.contains('\\') || name.contains("..") {
        return Err("invalid backup name".into());
    }
    fs::read_to_string(data_path(&app)?.join(BACKUP_DIR).join(name)).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn data_dir(app: AppHandle) -> Result<String, String> {
    Ok(data_path(&app)?.to_string_lossy().into_owned())
}

#[cfg(test)]
mod tests {
    use super::{date_string, write_dated};
    use std::fs;

    #[test]
    fn second_backup_folder() {
        let dir = std::env::temp_dir().join(format!("leaflet-backup-test-{}", std::process::id()));
        assert!(write_dated(&dir, "{}", "2026-01-01").is_err());
        assert!(!dir.exists());
        fs::create_dir(&dir).unwrap();
        for own in [
            "leaflet-backup-old.json",
            "notes.txt",
            "library-2020-01-01.json",
        ] {
            fs::write(dir.join(own), "mine").unwrap();
        }
        for day in 1..=31 {
            write_dated(&dir, "{}", &format!("2026-01-{day:02}")).unwrap();
        }
        write_dated(&dir, "[]", "2026-01-31").unwrap();
        assert_eq!(fs::read_dir(&dir).unwrap().count(), 30 + 3);
        assert!(!dir.join("leaflet-backup-2026-01-01.json").exists());
        assert_eq!(
            fs::read_to_string(dir.join("leaflet-backup-2026-01-31.json")).unwrap(),
            "[]"
        );
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn civil_dates() {
        assert_eq!(date_string(0), "1970-01-01");
        assert_eq!(date_string(951_782_400), "2000-02-29");
        assert_eq!(date_string(1_797_120_000), "2026-12-13");
    }
}
