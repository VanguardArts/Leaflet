// Leaflet — the folder that devices share to stay in sync.
//
// On computers this is an ordinary path. Android apps may only use a folder
// the user picked, through the system's document API, which works with handles
// instead of paths; see DevicePlugin.kt.

use std::fs;
use std::path::{Path, PathBuf};
use tauri::AppHandle;

pub const SYNC_DIR: &str = "Leaflet sync";
const UNAVAILABLE: &str = "The sync folder is not available.";

pub struct Entry {
    pub name: String,
    /// Changes whenever the file does.
    pub stamp: String,
}

pub enum Folder {
    Local(PathBuf),
    #[cfg(target_os = "android")]
    Picked(crate::device::Device, String),
}

/// `sub` is "" for the sync folder itself, or the name of a folder in it.
impl Folder {
    #[cfg_attr(not(target_os = "android"), allow(unused_variables))]
    pub fn open(app: &AppHandle, folder: &str) -> Result<Self, String> {
        #[cfg(target_os = "android")]
        if folder.starts_with("content://") {
            return Ok(Self::Picked(crate::device::Device::of(app), folder.into()));
        }
        let root = PathBuf::from(folder);
        if !root.is_dir() {
            return Err(UNAVAILABLE.into());
        }
        Ok(Self::Local(root.join(SYNC_DIR)))
    }

    pub fn list(&self, sub: &str) -> Result<Vec<Entry>, String> {
        match self {
            Self::Local(root) => Ok(fs::read_dir(root.join(sub))
                .into_iter()
                .flatten()
                .flatten()
                .filter_map(|entry| {
                    let meta = entry.metadata().ok().filter(|m| m.is_file())?;
                    let modified = meta
                        .modified()
                        .ok()
                        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                        .map_or(0, |d| d.as_millis());
                    Some(Entry {
                        name: entry.file_name().into_string().ok()?,
                        stamp: format!("{modified}-{}", meta.len()),
                    })
                })
                .collect()),
            #[cfg(target_os = "android")]
            Self::Picked(device, tree) => device.list(tree, sub),
        }
    }

    /// Copy a file out of the folder.
    pub fn fetch(&self, sub: &str, name: &str, to: &Path) -> Result<(), String> {
        match self {
            Self::Local(root) => copy_whole(&root.join(sub).join(name), to),
            #[cfg(target_os = "android")]
            Self::Picked(device, tree) => {
                let part = part_of(to);
                device.fetch(tree, sub, name, &part)?;
                fs::rename(&part, to).map_err(|e| e.to_string())
            }
        }
    }

    /// Copy a file into the folder, replacing one with the same name.
    pub fn store(&self, sub: &str, name: &str, from: &Path) -> Result<(), String> {
        match self {
            Self::Local(root) => {
                let dir = root.join(sub);
                fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
                copy_whole(from, &dir.join(name))
            }
            #[cfg(target_os = "android")]
            Self::Picked(device, tree) => device.store(tree, sub, name, from),
        }
    }
}

fn part_of(path: &Path) -> PathBuf {
    let name = path.file_name().unwrap_or_default().to_string_lossy();
    path.with_file_name(format!("{name}.part"))
}

/// Nobody ever sees a half-copied file under its real name.
fn copy_whole(from: &Path, to: &Path) -> Result<(), String> {
    let part = part_of(to);
    fs::copy(from, &part)
        .and_then(|_| fs::rename(&part, to))
        .map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_local_folder_stores_lists_and_fetches() {
        let base = std::env::temp_dir().join(format!("leaflet-folder-{}", std::process::id()));
        fs::create_dir_all(&base).unwrap();
        let folder = Folder::Local(base.join(SYNC_DIR));
        assert!(folder.list("pages").unwrap().is_empty());

        let source = base.join("source");
        fs::write(&source, "one").unwrap();
        folder.store("pages", "a.json", &source).unwrap();
        let first = folder.list("pages").unwrap();
        assert_eq!(first.len(), 1); // no .part file left behind
        assert_eq!(first[0].name, "a.json");

        fs::write(&source, "longer").unwrap();
        folder.store("pages", "a.json", &source).unwrap();
        assert_ne!(folder.list("pages").unwrap()[0].stamp, first[0].stamp);

        let copy = base.join("copy");
        folder.fetch("pages", "a.json", &copy).unwrap();
        assert_eq!(fs::read_to_string(copy).unwrap(), "longer");
        fs::remove_dir_all(base).unwrap();
    }
}
