// Leaflet — saved page copies, uploaded files, and the shared sync folder.
//
//   <app data>/pages/<bookmark id>.json   readable copy of a page (made by the
//                                         UI), or the text of an added file
//   <app data>/pages/<bookmark id>.html   exact copy of a page, if one was made
//   <app data>/files/<name>               files added to the library

use crate::folder::{Entry, Folder};
use base64::Engine;
use futures::stream::{self, StreamExt};
use serde::Serialize;
use serde_json::Value;
use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use tauri::AppHandle;

const MAX_IMAGE: usize = 3 * 1024 * 1024;
const MAX_IMAGES_TOTAL: usize = 20 * 1024 * 1024;
const MAX_STYLE: usize = 4 * 1024 * 1024;
const MAX_EXACT: usize = 60 * 1024 * 1024;
/// Largest file whose text is read for searching.
const MAX_READ: u64 = 200 * 1024 * 1024;
const MAX_FILE: u64 = 500 * 1024 * 1024;

/// Lowercase text of every saved page, for searching. Loaded on first use.
#[derive(Default)]
pub struct PageText(Mutex<Option<HashMap<String, String>>>);

fn safe_name(name: &str) -> Result<&str, String> {
    let ok = !name.is_empty()
        && name.len() <= 200
        && !name.starts_with('.')
        && !name.contains(['/', '\\', ':', '\0']);
    if ok {
        Ok(name)
    } else {
        Err("invalid name".into())
    }
}

fn sub_dir(app: &AppHandle, name: &str) -> Result<PathBuf, String> {
    let dir = crate::storage::data_path(app)?.join(name);
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir)
}

fn page_path(app: &AppHandle, id: &str) -> Result<PathBuf, String> {
    Ok(sub_dir(app, "pages")?.join(format!("{}.json", safe_name(id)?)))
}

fn exact_path(app: &AppHandle, id: &str) -> Result<PathBuf, String> {
    Ok(sub_dir(app, "pages")?.join(format!("{}.html", safe_name(id)?)))
}

/// The names a bookmark's stored copies can have.
fn page_names(ids: &[String]) -> impl Iterator<Item = String> + '_ {
    ids.iter()
        .flat_map(|id| [format!("{id}.json"), format!("{id}.html")])
}

fn text_of(page: &str) -> Option<String> {
    let v: Value = serde_json::from_str(page).ok()?;
    Some(fold(v.get("text")?.as_str()?))
}

#[tauri::command]
pub async fn save_page(
    app: AppHandle,
    cache: tauri::State<'_, PageText>,
    id: String,
    page: String,
) -> Result<(), String> {
    crate::storage::atomic_write(&page_path(&app, &id)?, &page)?;
    if let (Some(map), Some(text)) = (cache.0.lock().unwrap().as_mut(), text_of(&page)) {
        map.insert(id, text);
    }
    Ok(())
}

#[tauri::command]
pub async fn read_page(app: AppHandle, id: String) -> Result<Option<String>, String> {
    let path = page_path(&app, &id)?;
    if !path.exists() {
        return Ok(None);
    }
    fs::read_to_string(path)
        .map(Some)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn save_exact(app: AppHandle, id: String, html: String) -> Result<(), String> {
    if html.len() > MAX_EXACT {
        return Err("The page is too large to keep an exact copy.".into());
    }
    crate::storage::atomic_write(&exact_path(&app, &id)?, &html)
}

#[tauri::command]
pub async fn read_exact(app: AppHandle, id: String) -> Result<Option<String>, String> {
    let path = exact_path(&app, &id)?;
    if !path.exists() {
        return Ok(None);
    }
    fs::read_to_string(path)
        .map(Some)
        .map_err(|e| e.to_string())
}

/// Which of these bookmarks have no stored text yet.
#[tauri::command]
pub async fn missing_pages(app: AppHandle, ids: Vec<String>) -> Result<Vec<String>, String> {
    let dir = sub_dir(&app, "pages")?;
    Ok(ids
        .into_iter()
        .filter(|id| safe_name(id).is_ok() && !dir.join(format!("{id}.json")).exists())
        .collect())
}

/// Delete stored pages and files that no bookmark uses. Returns bytes freed.
#[tauri::command]
pub async fn prune_assets(
    app: AppHandle,
    cache: tauri::State<'_, PageText>,
    pages: Vec<String>,
    files: Vec<String>,
) -> Result<u64, String> {
    let mut freed = 0;
    let pages = page_names(&pages).collect();
    let files = files.into_iter().collect();
    let used: [(&str, HashSet<String>); 2] = [("pages", pages), ("files", files)];
    for (kind, used) in used {
        for entry in fs::read_dir(sub_dir(&app, kind)?)
            .into_iter()
            .flatten()
            .flatten()
        {
            let Ok(meta) = entry.metadata() else { continue };
            let unused = !used.contains(entry.file_name().to_string_lossy().as_ref());
            if meta.is_file() && unused && fs::remove_file(entry.path()).is_ok() {
                freed += meta.len();
            }
        }
    }
    *cache.0.lock().unwrap() = None;
    Ok(freed)
}

/// Typed and typographic characters count as the same; see `fold` in search.ts.
fn fold(text: &str) -> String {
    text.to_lowercase()
        .chars()
        .map(|c| match c {
            '\u{2010}'..='\u{2015}' | '\u{2212}' => '-',
            '\u{2018}' | '\u{2019}' => '\'',
            '\u{201c}' | '\u{201d}' => '"',
            '\u{a0}' | '\u{2009}' | '\u{202f}' => ' ',
            c => c,
        })
        .collect()
}

/// For each term, the ids of the pages whose text contains it.
#[tauri::command]
pub async fn search_pages(
    app: AppHandle,
    cache: tauri::State<'_, PageText>,
    terms: Vec<String>,
) -> Result<Vec<Vec<String>>, String> {
    let dir = sub_dir(&app, "pages")?;
    let mut guard = cache.0.lock().unwrap();
    let pages = guard.get_or_insert_with(|| load_texts(&dir));
    Ok(terms
        .iter()
        .map(|t| {
            let t = fold(t);
            pages
                .iter()
                .filter(|(_, text)| text.contains(&t))
                .map(|(id, _)| id.clone())
                .collect()
        })
        .collect())
}

fn load_texts(dir: &Path) -> HashMap<String, String> {
    fs::read_dir(dir)
        .into_iter()
        .flatten()
        .flatten()
        .filter_map(|e| {
            let name = e.file_name().into_string().ok()?;
            let id = name.strip_suffix(".json")?.to_string();
            Some((id, text_of(&fs::read_to_string(e.path()).ok()?)?))
        })
        .collect()
}

/// Download images (and fonts, when asked) as data: URIs, so that a saved page
/// needs no network.
#[tauri::command]
pub async fn fetch_images(
    urls: Vec<String>,
    fonts: Option<bool>,
) -> Result<HashMap<String, String>, String> {
    let client = crate::net::client(20)?;
    let fonts = fonts.unwrap_or(false);
    let mut images = stream::iter(urls.into_iter().take(150))
        .map(|url| {
            let client = client.clone();
            async move {
                let data = fetch_asset(&client, &url, fonts).await;
                (url, data)
            }
        })
        .buffer_unordered(6);
    let mut out = HashMap::new();
    let mut total = 0;
    while let Some((url, data)) = images.next().await {
        if let Some(data) = data {
            total += data.len();
            if total > MAX_IMAGES_TOTAL {
                break;
            }
            out.insert(url, data);
        }
    }
    Ok(out)
}

/// The type to store an asset under, or None when it is not wanted.
fn asset_kind(url: &str, kind: &str, fonts: bool) -> Option<String> {
    if kind.starts_with("image/") {
        return Some(kind.into());
    }
    if !fonts {
        return None;
    }
    // Many servers send fonts with a vague type, so go by the name as well.
    let path = url.split(['?', '#']).next()?.to_ascii_lowercase();
    ["woff2", "woff", "ttf", "otf"]
        .iter()
        .find(|ext| path.ends_with(&format!(".{ext}")))
        .map(|ext| format!("font/{ext}"))
        .or_else(|| kind.starts_with("font/").then(|| kind.into()))
}

async fn body_up_to(resp: reqwest::Response, limit: usize) -> Option<Vec<u8>> {
    let mut body = Vec::new();
    let mut stream = resp.bytes_stream();
    while let Some(chunk) = stream.next().await {
        body.extend_from_slice(&chunk.ok()?);
        if body.len() > limit {
            return None;
        }
    }
    Some(body)
}

fn content_type(resp: &reqwest::Response) -> Option<String> {
    let kind = resp
        .headers()
        .get(reqwest::header::CONTENT_TYPE)?
        .to_str()
        .ok()?;
    Some(kind.split(';').next()?.trim().to_ascii_lowercase())
}

async fn fetch_asset(client: &reqwest::Client, url: &str, fonts: bool) -> Option<String> {
    crate::net::ensure_web_url(url).ok()?;
    let resp = client.get(url).send().await.ok()?.error_for_status().ok()?;
    let kind = asset_kind(url, &content_type(&resp).unwrap_or_default(), fonts)?;
    let body = body_up_to(resp, MAX_IMAGE).await?;
    let data = base64::engine::general_purpose::STANDARD.encode(body);
    Some(format!("data:{kind};base64,{data}"))
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Stylesheet {
    /// Address after redirects: the base for links inside the sheet.
    final_url: String,
    text: String,
}

/// Download style sheets, for exact page copies.
#[tauri::command]
pub async fn fetch_styles(urls: Vec<String>) -> Result<HashMap<String, Stylesheet>, String> {
    let client = crate::net::client(20)?;
    Ok(stream::iter(urls.into_iter().take(60))
        .map(|url| {
            let client = client.clone();
            async move {
                let sheet = fetch_style(&client, &url).await?;
                Some((url, sheet))
            }
        })
        .buffer_unordered(6)
        .filter_map(|x| async move { x })
        .collect()
        .await)
}

async fn fetch_style(client: &reqwest::Client, url: &str) -> Option<Stylesheet> {
    crate::net::ensure_web_url(url).ok()?;
    let resp = client.get(url).send().await.ok()?.error_for_status().ok()?;
    if content_type(&resp)? != "text/css" {
        return None;
    }
    let final_url = resp.url().to_string();
    let body = body_up_to(resp, MAX_STYLE).await?;
    Some(Stylesheet {
        final_url,
        text: String::from_utf8_lossy(&body).into_owned(),
    })
}

// ---------------------------------------------------------------------------
// Files
// ---------------------------------------------------------------------------

/// Copy a file into the library folder. Returns the name it is stored under.
#[tauri::command]
pub async fn add_file(app: AppHandle, path: String) -> Result<String, String> {
    #[cfg(target_os = "android")]
    if path.starts_with("content://") {
        let device = crate::device::Device::of(&app);
        let dir = sub_dir(&app, "files")?;
        let target = free_name(&dir, &device.document_name(&path)?)?;
        device.copy_document(&path, &dir.join(&target), MAX_FILE)?;
        return Ok(target);
    }
    let source = PathBuf::from(&path);
    let meta = fs::metadata(&source).map_err(|e| e.to_string())?;
    if !meta.is_file() {
        return Err("not a file".into());
    }
    if meta.len() > MAX_FILE {
        return Err("files can be at most 500 MB".into());
    }
    let name = source
        .file_name()
        .and_then(|n| n.to_str())
        .ok_or("unsupported file name")?;
    let dir = sub_dir(&app, "files")?;
    let target = free_name(&dir, name)?;
    fs::copy(&source, dir.join(&target)).map_err(|e| e.to_string())?;
    Ok(target)
}

#[derive(serde::Deserialize)]
pub struct Exported {
    file: String,
    /// Where it goes inside the archive.
    name: String,
}

/// Write stored files into one ZIP file. Returns how many were there.
#[cfg(desktop)]
#[tauri::command]
pub async fn export_files(
    app: AppHandle,
    files: Vec<Exported>,
    path: String,
) -> Result<usize, String> {
    write_zip(&sub_dir(&app, "files")?, &files, Path::new(&path))
}

#[cfg(desktop)]
fn write_zip(dir: &Path, files: &[Exported], to: &Path) -> Result<usize, String> {
    // Stored as they are: most kinds of files are compressed already.
    let options = zip::write::SimpleFileOptions::default()
        .compression_method(zip::CompressionMethod::Stored)
        .large_file(true);
    let part = to.with_extension("zip.part");
    let write = || -> Result<usize, String> {
        let mut out = zip::ZipWriter::new(fs::File::create(&part).map_err(|e| e.to_string())?);
        let mut count = 0;
        for f in files {
            let Ok(mut from) = fs::File::open(dir.join(safe_name(&f.file)?)) else {
                continue; // not on this device yet
            };
            out.start_file(f.name.as_str(), options)
                .map_err(|e| e.to_string())?;
            std::io::copy(&mut from, &mut out).map_err(|e| e.to_string())?;
            count += 1;
        }
        out.finish().map_err(|e| e.to_string())?;
        fs::rename(&part, to).map_err(|e| e.to_string())?;
        Ok(count)
    };
    write().inspect_err(|_| {
        let _ = fs::remove_file(&part);
    })
}

/// Download the PDF or EPUB file behind a link into the library folder.
/// Returns the name it is stored under.
#[tauri::command]
pub async fn fetch_file(app: AppHandle, url: String) -> Result<String, String> {
    crate::net::ensure_web_url(&url)?;
    let resp = crate::net::client(180)?
        .get(url.trim())
        .send()
        .await
        .and_then(|r| r.error_for_status())
        .map_err(|e| e.to_string())?;
    let last = resp
        .url()
        .path_segments()
        .and_then(|mut s| s.next_back())
        .unwrap_or("")
        .to_string();
    let body = body_up_to(resp, MAX_READ as usize)
        .await
        .ok_or("the file is too large or the download stopped")?;
    let ext = document_kind(&body).ok_or("that link is not a PDF or EPUB file")?;
    let dir = sub_dir(&app, "files")?;
    let target = free_name(&dir, &document_name(&last, ext))?;
    fs::write(dir.join(&target), body).map_err(|e| e.to_string())?;
    Ok(target)
}

/// What a download really is, whatever its address or the server says.
fn document_kind(body: &[u8]) -> Option<&'static str> {
    let start = &body[..body.len().min(1024)];
    if start.windows(5).any(|w| w == b"%PDF-") {
        Some("pdf")
    } else if start.starts_with(b"PK") && start.windows(20).any(|w| w == b"application/epub+zip") {
        Some("epub")
    } else {
        None
    }
}

fn document_name(last: &str, ext: &str) -> String {
    let name = percent_encoding::percent_decode_str(last)
        .decode_utf8_lossy()
        .into_owned();
    let lower = name.to_ascii_lowercase();
    let stem = match lower.strip_suffix(&format!(".{ext}")) {
        Some(s) => name.chars().take(s.chars().count()).collect(),
        None => name,
    };
    let stem: String = stem.chars().take(60).collect();
    let stem = stem.trim();
    format!("{}.{ext}", if stem.is_empty() { "document" } else { stem })
}

fn free_name(dir: &Path, name: &str) -> Result<String, String> {
    let clean: String = name
        .trim_start_matches('.')
        .chars()
        .map(|c| {
            if c.is_control() || "/\\:*?\"<>|".contains(c) {
                '_'
            } else {
                c
            }
        })
        .collect();
    let clean = safe_name(&clean)?.to_string();
    let (stem, ext) = match clean.rsplit_once('.') {
        Some((s, e)) if !s.is_empty() => (s.to_string(), format!(".{e}")),
        _ => (clean.clone(), String::new()),
    };
    (1..10_000)
        .map(|i| {
            if i == 1 {
                clean.clone()
            } else {
                format!("{stem} ({i}){ext}")
            }
        })
        .find(|n| !dir.join(n).exists())
        .ok_or_else(|| "too many files with that name".into())
}

/// Full path of a stored file, to open it with the system's default app.
#[tauri::command]
pub fn file_path(app: AppHandle, name: String) -> Result<String, String> {
    let path = sub_dir(&app, "files")?.join(safe_name(&name)?);
    if !path.is_file() {
        return Err("The file is not on this device.".into());
    }
    Ok(path.to_string_lossy().into_owned())
}

/// Contents of a stored file, so that the UI can read its text.
#[tauri::command]
pub async fn read_file(app: AppHandle, name: String) -> Result<tauri::ipc::Response, String> {
    let path = sub_dir(&app, "files")?.join(safe_name(&name)?);
    let meta = fs::metadata(&path).map_err(|e| e.to_string())?;
    if !meta.is_file() || meta.len() > MAX_READ {
        return Err("The file is too large to search.".into());
    }
    let bytes = fs::read(path).map_err(|e| e.to_string())?;
    Ok(tauri::ipc::Response::new(bytes))
}

// ---------------------------------------------------------------------------
// Sync folder (Syncthing, Nextcloud, Dropbox, a network share…)
// ---------------------------------------------------------------------------

#[derive(Serialize)]
pub struct DeviceFile {
    device: String,
    text: String,
}

/// Write this device's file. Each device only ever writes its own, so the
/// folder service never sees two devices changing the same file.
#[tauri::command]
pub async fn sync_write(
    app: AppHandle,
    folder: String,
    device: String,
    text: String,
) -> Result<(), String> {
    let name = format!("{}.json", safe_name(&device)?);
    let outgoing = crate::storage::data_path(&app)?.join("sync-outgoing.json");
    crate::storage::atomic_write(&outgoing, &text)?;
    let stored = Folder::open(&app, &folder)?.store("", &name, &outgoing);
    let _ = fs::remove_file(outgoing);
    stored
}

/// Read the other devices' files that changed since `seen` (device → stamp).
#[tauri::command]
pub async fn sync_read(
    app: AppHandle,
    folder: String,
    device: String,
    seen: HashMap<String, String>,
) -> Result<(Vec<DeviceFile>, HashMap<String, String>), String> {
    let folder = Folder::open(&app, &folder)?;
    let incoming = crate::storage::data_path(&app)?.join("sync-incoming.json");
    let mut files = Vec::new();
    let mut stamps = HashMap::new();
    for Entry { name, stamp } in folder.list("")? {
        let Some(id) = name.strip_suffix(".json") else {
            continue;
        };
        if id == device {
            continue;
        }
        if seen.get(id) != Some(&stamp) {
            let text = folder
                .fetch("", &name, &incoming)
                .and_then(|_| fs::read_to_string(&incoming).map_err(|e| e.to_string()));
            match text {
                Ok(text) => files.push(DeviceFile {
                    device: id.into(),
                    text,
                }),
                Err(_) => continue, // still being written: try again next time
            }
        }
        stamps.insert(id.to_string(), stamp);
    }
    let _ = fs::remove_file(incoming);
    Ok((files, stamps))
}

/// This device's own sync record, kept apart from the shared folder.
#[tauri::command]
pub async fn load_sync_state(app: AppHandle) -> Result<Option<String>, String> {
    let path = crate::storage::data_path(&app)?.join("sync-state.json");
    if !path.exists() {
        return Ok(None);
    }
    fs::read_to_string(path)
        .map(Some)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn save_sync_state(app: AppHandle, text: Option<String>) -> Result<(), String> {
    let path = crate::storage::data_path(&app)?.join("sync-state.json");
    match text {
        Some(text) => crate::storage::atomic_write(&path, &text),
        None if path.exists() => fs::remove_file(path).map_err(|e| e.to_string()),
        None => Ok(()),
    }
}

/// Copy saved pages and files that only one side has, in both directions.
/// `keep` lists what the library still uses, so deleted ones are not revived.
#[tauri::command]
pub async fn sync_assets(
    app: AppHandle,
    cache: tauri::State<'_, PageText>,
    folder: String,
    pages: Vec<String>,
    files: Vec<String>,
) -> Result<usize, String> {
    let folder = Folder::open(&app, &folder)?;
    let mut copied = 0;
    for (kind, names) in [("pages", page_names(&pages).collect()), ("files", files)] {
        let here = sub_dir(&app, kind)?;
        let there: HashSet<String> = folder.list(kind)?.into_iter().map(|e| e.name).collect();
        for name in names {
            let Ok(name) = safe_name(&name) else { continue };
            let local = here.join(name);
            let done = match (local.exists(), there.contains(name)) {
                (true, false) => folder.store(kind, name, &local),
                (false, true) => folder.fetch(kind, name, &local),
                _ => continue,
            };
            if done.is_ok() {
                copied += 1;
            }
        }
    }
    if copied > 0 {
        *cache.0.lock().unwrap() = None;
    }
    Ok(copied)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn typographic_characters_match_typed_ones() {
        assert_eq!(
            fold("Don\u{2019}t \u{2013} \u{201c}A\u{a0}B\u{201d}"),
            "don't - \"a b\""
        );
    }

    #[cfg(desktop)]
    #[test]
    fn files_are_exported_with_their_folders() {
        let dir = std::env::temp_dir().join(format!("leaflet-zip-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join("a.txt"), "hello").unwrap();
        let wanted = |file: &str, name: &str| Exported {
            file: file.into(),
            name: name.into(),
        };
        let to = dir.join("out.zip");
        let files = [
            wanted("a.txt", "Work/a.txt"),
            wanted("gone.txt", "gone.txt"),
        ];
        assert_eq!(write_zip(&dir, &files, &to), Ok(1));
        let mut zip = zip::ZipArchive::new(fs::File::open(&to).unwrap()).unwrap();
        assert_eq!(zip.len(), 1);
        let text = std::io::read_to_string(zip.by_name("Work/a.txt").unwrap()).unwrap();
        assert_eq!(text, "hello");
        assert!(write_zip(&dir, &[wanted("../x", "x")], &to).is_err());
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn names_cannot_leave_the_folder() {
        for bad in ["", "..", "../x", "a/b", "a\\b", "C:x", ".hidden"] {
            assert!(safe_name(bad).is_err(), "{bad}");
        }
        assert!(safe_name("n_abc_1_x").is_ok());
        assert!(safe_name("Report v1.2.pdf").is_ok());
    }

    #[test]
    fn stored_files_never_overwrite_each_other() {
        let dir = std::env::temp_dir().join(format!("leaflet-test-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        assert_eq!(free_name(&dir, "a.pdf").unwrap(), "a.pdf");
        fs::write(dir.join("a.pdf"), "x").unwrap();
        assert_eq!(free_name(&dir, "a.pdf").unwrap(), "a (2).pdf");
        assert_eq!(free_name(&dir, "a<b>?.pdf").unwrap(), "a_b__.pdf");
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn downloads_are_named_after_what_they_are() {
        assert_eq!(document_kind(b"%PDF-1.7 ..."), Some("pdf"));
        assert_eq!(document_kind(b"<html>"), None);
        assert_eq!(
            document_kind(b"PK\x03\x04......mimetypeapplication/epub+zip"),
            Some("epub")
        );
        assert_eq!(document_name("My%20Paper.PDF", "pdf"), "My Paper.pdf");
        assert_eq!(document_name("2301.00001", "pdf"), "2301.00001.pdf");
        assert_eq!(document_name("", "epub"), "document.epub");
    }

    #[test]
    fn only_images_and_fonts_are_kept() {
        let kind = |url, kind, fonts| asset_kind(url, kind, fonts);
        assert_eq!(
            kind("https://a.test/x", "image/png", false).unwrap(),
            "image/png"
        );
        assert!(kind("https://a.test/x.woff2", "font/woff2", false).is_none());
        assert_eq!(
            kind(
                "https://a.test/x.woff2?v=1",
                "application/octet-stream",
                true
            )
            .unwrap(),
            "font/woff2"
        );
        assert!(kind("https://a.test/x.html", "text/html", true).is_none());
    }

    #[test]
    fn page_text_is_lowercased() {
        assert_eq!(text_of(r#"{"text":"Hello WORLD"}"#).unwrap(), "hello world");
        assert!(text_of("{").is_none());
    }
}
