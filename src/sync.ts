// Leaflet — keeps the library in step with a folder the user shares between
// devices. See sync-merge.ts for how changes are combined.

import { indexFiles } from "./file-text";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { isAndroid, isTauri, native } from "./backend";
import { allBookmarks, countNodes } from "./model";
import { adoptLibrary, libraryReadable, libraryVersion, notify, saveSettings, state } from "./store";
import { capture, emptyDoc, materialize, merge, parseDoc, sameLibrary, type SyncDoc } from "./sync-merge";
import { h, openModal, toast } from "./ui";
import { locale, tr } from "./i18n";

const DEVICE_KEY = "leaflet.deviceId";
const EVERY_MS = 30_000;

interface DeviceFile {
  device: string;
  text: string;
}

let doc: SyncDoc | null = null;
let seen: Record<string, string> = {};
let lastVersion = -1;
/** What we wrote last. Without this, devices would answer each other forever. */
let written = "";
let busy = false;
export const syncStatus = { at: 0, error: null as string | null };

function deviceId(): string {
  let id = localStorage.getItem(DEVICE_KEY);
  if (!id) {
    id = `device-${crypto.randomUUID()}`;
    localStorage.setItem(DEVICE_KEY, id);
  }
  return id;
}

const readFolder = (folder: string, known: Record<string, string>) =>
  native<[DeviceFile[], Record<string, string>]>("sync_read", { folder, device: deviceId(), seen: known });

export async function syncNow(): Promise<void> {
  const folder = state.settings.syncFolder;
  if (!folder || busy || !isTauri() || !libraryReadable()) return;
  busy = true;
  try {
    if (!doc) {
      const text = await native<string | null>("load_sync_state");
      doc = (text && parseDoc(text)) || emptyDoc();
    }
    const [files, stamps] = await readFolder(folder, seen);
    if (folder !== state.settings.syncFolder) return;
    // From here to adoptLibrary nothing may await: the library must not
    // change between being recorded and being replaced.
    // A library with nothing in it at all, not even trash, means it was lost
    // or reset. Take it back from the folder instead of deleting everywhere.
    const lost = !state.lib.forest.length && !state.lib.trash.length;
    const before: SyncDoc = lost ? emptyDoc() : doc;
    const unchanged = libraryVersion() === lastVersion && !files.length;
    if (!unchanged) {
      let next = capture(before, state.lib);
      for (const f of files) {
        const theirs = parseDoc(f.text);
        if (theirs) next = merge(next, theirs);
        else delete stamps[f.device]; // half-written: look again next time
      }
      if (files.length) {
        const lib = materialize(next);
        if (!sameLibrary(lib, state.lib)) adoptLibrary(lib);
      }
      doc = next;
      lastVersion = libraryVersion();
      const text = JSON.stringify(next);
      if (text !== written) {
        await native("save_sync_state", { text });
        await native("sync_write", { folder, device: deviceId(), text });
        written = text;
      }
    }
    seen = stamps;
    const nodes = allBookmarks(state.lib.forest).map((i) => i.node);
    await native("sync_assets", {
      folder,
      pages: nodes.filter((n) => n.archivedAt || n.file).map((n) => n.id),
      files: nodes.filter((n) => n.file).map((n) => n.file),
    });
    void indexFiles();
    syncStatus.at = Date.now();
    syncStatus.error = null;
  } catch (e) {
    syncStatus.error = e instanceof Error ? e.message : String(e);
    lastVersion = -1; // try everything again
  } finally {
    busy = false;
    notify();
  }
}

export function initSync(): void {
  if (!isTauri()) return;
  window.setInterval(() => void syncNow(), EVERY_MS);
  window.addEventListener("focus", () => void syncNow());
  // On a phone the app may be stopped at any time once it is out of sight.
  document.addEventListener("visibilitychange", () => void syncNow());
  void syncNow();
}

async function resetState(): Promise<void> {
  doc = null;
  seen = {};
  lastVersion = -1;
  written = "";
  await native("save_sync_state", { text: null });
}

export async function turnSyncOff(): Promise<void> {
  state.settings.syncFolder = "";
  saveSettings();
  await resetState();
  notify();
}

async function pickFolder(): Promise<{ folder: string; name: string } | null> {
  if (isAndroid()) {
    const { uri, name } = await native<{ uri?: string | null; name?: string | null }>("pick_folder");
    return uri ? { folder: uri, name: name || tr("the folder you chose") } : null;
  }
  const folder = await openDialog({ directory: true, title: tr("Choose a folder that your devices share") });
  return typeof folder === "string" ? { folder, name: folder } : null;
}

/** Pick a folder; when it already holds a library, ask what to do with ours. */
export async function turnSyncOn(): Promise<boolean> {
  const picked = await pickFolder();
  if (!picked) return false;
  const { folder, name } = picked;
  let files: DeviceFile[];
  try {
    [files] = await readFolder(folder, {});
  } catch (e) {
    toast(tr("Couldn't use that folder: {0}", e));
    return false;
  }
  const docs = files.map((f) => parseDoc(f.text)).filter((d): d is SyncDoc => !!d);
  let replace = false;
  if (docs.length && state.lib.forest.length) {
    const there = countNodes(materialize(docs.reduce(merge)).forest).bookmarks;
    const here = countNodes(state.lib.forest).bookmarks;
    const choice = await chooseFirstSync(here, there);
    if (!choice) return false;
    replace = choice === "replace";
  }
  await resetState();
  if (replace) adoptLibrary(materialize(docs.reduce(merge)));
  state.settings.syncFolder = folder;
  state.settings.syncFolderName = name;
  saveSettings();
  await syncNow();
  if (syncStatus.error) toast(tr("Sync problem: {0}", syncStatus.error));
  else toast(tr("Sync is on"));
  return true;
}

function chooseFirstSync(here: number, there: number): Promise<"replace" | "merge" | null> {
  return new Promise((resolve) => {
    let result: "replace" | "merge" | null = null;
    const m = openModal(tr("This folder already has a Leaflet library"), { onClose: () => resolve(result) });
    const pick = (r: "replace" | "merge") => () => {
      result = r;
      m.close();
    };
    m.body.append(
      h("p", { textContent: tr("The folder holds {0} bookmarks. This device has {1}.", there.toLocaleString(locale()), here.toLocaleString(locale())) }),
      h("p.muted", { textContent: tr("Use the folder's library if both started from the same bookmarks: keeping both would give you two of everything. A daily backup of this device's library stays in Settings → Backups.") }),
    );
    m.footer.append(
      h("button.btn.secondary", { type: "button", textContent: tr("Cancel"), onclick: () => m.close() }),
      h("button.btn.secondary", { type: "button", textContent: tr("Keep both"), onclick: pick("merge") }),
      h("button.btn.primary", { type: "button", textContent: tr("Use the folder's library"), onclick: pick("replace") }),
    );
  });
}
