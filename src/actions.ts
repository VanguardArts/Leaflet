// Leaflet — user-level actions that combine the store, native backend and UI
// feedback (toasts, progress dialogs, file pickers).

import { indexFiles } from "./file-text";
import { open as openDialog, save as saveDialog } from "@tauri-apps/plugin-dialog";
import { readTextFile, writeTextFile } from "@tauri-apps/plugin-fs";
import { openPath, openUrl } from "@tauri-apps/plugin-opener";
import type { Node } from "./model";
import { allBookmarks, findById, makeBookmark, nowSeconds } from "./model";
import { canView, openDocument } from "./doc-viewer";
import { checkLinks, fetchMeta, isAndroid, isTauri, native } from "./backend";
import { keepCopy } from "./pages";
import { exportAs, EXPORT_FORMATS, filesIn, importAny, type ExportFormat } from "./formats";
import { serializeNetscape } from "./parser";
import {
  addBookmarks,
  getNode,
  importForest,
  isInTrash,
  mutate,
  notify,
  patchSilently,
  setLinkedFile,
  state,
  touchVisit,
  trashNodes,
  undo,
} from "./store";
import { confirmDialog, h, openModal, showToast, toast } from "./ui";
import { isWebUrl, withScheme } from "./urls";
import type { ShareOptions } from "./share-page";
import { isDead, looksOffline } from "./link-check";
import { locale, tr, trn } from "./i18n";

// ---------------------------------------------------------------------------
// Opening & copying
// ---------------------------------------------------------------------------

export async function openLink(url: string): Promise<void> {
  if (!url) return;
  try {
    if (isTauri()) await openUrl(url);
    else window.open(url, "_blank", "noopener,noreferrer");
  } catch (e) {
    toast(tr("Couldn't open link: {0}", e));
  }
}

export async function openBookmarks(ids: string[]): Promise<void> {
  const nodes = ids.map(getNode).filter((n): n is Node => !!n && n.type === "bookmark" && !!n.url);
  if (nodes.length > 10 && !(await confirmDialog(tr("Open links"), tr("Open {0} links in your browser?", nodes.length), { confirm: tr("Open all") }))) return;
  for (const n of nodes) {
    // A web page that also has a file (a saved PDF) still opens as a page.
    if (n.file && !isWebUrl(n.url)) {
      if (nodes.length === 1 && canView(n)) await openDocument(n.id);
      else await openStoredFile(n.file);
    }
    else await openLink(n.url);
    if (!isInTrash(n.id)) touchVisit(n.id);
  }
}

export async function openStoredFile(name: string): Promise<void> {
  try {
    if (isAndroid()) await native("open_file", { name });
    else await openPath(await native<string>("file_path", { name }));
  } catch (e) {
    toast(tr("Couldn't open the file: {0}", e instanceof Error ? e.message : e));
  }
}

/** Copy files into the library (PDFs, images, e-books…). */
export async function addFiles(folderId: string | null): Promise<void> {
  if (!isTauri()) return toast(tr("Adding files needs the Leaflet app."));
  const picked = await openDialog({ multiple: true, title: tr("Add files to Leaflet") });
  await storeFiles(Array.isArray(picked) ? picked : picked ? [picked] : [], folderId);
}

/** Copy files into the library and add a bookmark for each. */
export async function storeFiles(paths: string[], folderId: string | null): Promise<void> {
  const nodes: Node[] = [];
  for (const path of paths) {
    try {
      const file = await native<string>("add_file", { path });
      nodes.push({ ...makeBookmark(baseName(file), `file:///${encodeURIComponent(file)}`), file });
    } catch (e) {
      toast(tr("Couldn't add {0}: {1}", isAndroid() ? tr("the file") : path.split(/[\\/]/).pop(), e));
    }
  }
  if (!nodes.length) return;
  addBookmarks(folderId, nodes, nodes.length > 1 ? tr("Add {0} files", nodes.length) : tr("Add file"));
  void indexFiles();
  toast(nodes.length === 1 ? tr("File added") : tr("{0} files added", nodes.length), { label: tr("Undo"), run: () => undo() });
}

export async function copyText(text: string, what = tr("Link")): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    toast(tr("Copied: {0}", what));
  } catch {
    toast(tr("Clipboard unavailable"));
  }
}

export function copyLinks(ids: string[]): void {
  const urls = ids.map(getNode).filter((n): n is Node => !!n && n.type === "bookmark").map((n) => n.url);
  if (urls.length) void copyText(urls.join("\n"), urls.length > 1 ? tr("{0} links", urls.length) : tr("Link"));
}

export function trashWithUndo(ids: string[]): void {
  const n = trashNodes(ids);
  if (n) toast(n === 1 ? tr("Moved to trash") : tr("{0} items moved to trash", n), { label: tr("Undo"), run: () => undo() });
}

// ---------------------------------------------------------------------------
// Progress dialog for long-running batch jobs
// ---------------------------------------------------------------------------

interface Progress {
  update(done: number, total: number, label?: string): void;
  cancelled(): boolean;
  close(): void;
}

function progressDialog(title: string): Progress {
  let cancelled = false;
  const m = openModal(title, { onClose: () => (cancelled = true) });
  const bar = h("div.progress-fill");
  const label = h("p.muted", { textContent: tr("Starting…") });
  m.body.append(h("div.progress", {}, bar), label);
  m.footer.append(h("button.btn.secondary", { type: "button", textContent: tr("Cancel"), onclick: () => m.close() }));
  return {
    update(done, total, text) {
      bar.style.width = `${total ? Math.round((done / total) * 100) : 0}%`;
      label.textContent = text ?? tr("{0} of {1}", done, total);
    },
    cancelled: () => cancelled,
    close: () => {
      cancelled = false;
      m.close();
    },
  };
}

async function pool<T>(items: T[], size: number, fn: (item: T) => Promise<void>, stop: () => boolean): Promise<void> {
  let i = 0;
  const workers = Array.from({ length: Math.min(size, items.length) }, async () => {
    while (i < items.length && !stop()) {
      const item = items[i++];
      await fn(item);
    }
  });
  await Promise.all(workers);
}

const progressText = (done: number, total: number, ok: number): string =>
  tr("{0} of {1} · {2} done", ...[done, total, ok].map((n) => n.toLocaleString(locale())));

/** Run a job over many bookmarks with a progress window. Returns how many worked. */
export async function runBatch(title: string, ids: string[], size: number, job: (id: string) => Promise<void>): Promise<number> {
  const p = progressDialog(title);
  let done = 0;
  let ok = 0;
  await pool(
    ids,
    size,
    async (id) => {
      try {
        await job(id);
        ok++;
      } catch {
        /* counted as not done */
      }
      p.update(++done, ids.length, progressText(done, ids.length, ok));
    },
    p.cancelled,
  );
  p.close();
  return ok;
}

// ---------------------------------------------------------------------------
// Metadata
// ---------------------------------------------------------------------------

function looksUntitled(n: Node): boolean {
  const t = n.title.trim();
  return !t || t === n.url || t === "New bookmark" || /^https?:\/\//i.test(t);
}

/** Fill in metadata for one bookmark. Only empty fields are filled unless `force`. */
export async function enrich(id: string, force = false): Promise<boolean> {
  const node = getNode(id);
  if (!node || node.type !== "bookmark" || !isWebUrl(node.url)) return false;
  try {
    const meta = await fetchMeta(node.url);
    const patch: Partial<Node> = { checkedAt: nowSeconds() };
    if (meta.status !== undefined) patch.broken = isDead({ status: meta.status, ok: meta.status < 400 || [401, 403, 405, 429].includes(meta.status) }, state.settings.linkRules);
    if (meta.title && (force || looksUntitled(node))) patch.title = meta.title;
    if (meta.description && (force || !node.excerpt)) patch.excerpt = meta.description;
    if (meta.cover && (force || !node.cover)) patch.cover = meta.cover;
    if (meta.icon && (force || !node.icon)) patch.icon = meta.icon;
    if (!patch.broken) delete patch.broken;
    patchSilently(id, patch);
    return true;
  } catch {
    return false;
  }
}

export async function refreshMetadata(ids: string[], force = true): Promise<void> {
  if (!isTauri()) {
    toast(tr("Fetching page details needs the Leaflet app."));
    return;
  }
  const targets = ids.filter((id) => {
    const n = getNode(id);
    return n && n.type === "bookmark" && isWebUrl(n.url);
  });
  if (!targets.length) return toast(tr("Nothing to refresh."));
  if (targets.length === 1) {
    toast(tr("Fetching page details…"), undefined, 1500);
    const ok = await enrich(targets[0], force);
    toast(ok ? tr("Details updated") : tr("Couldn't reach that page"));
    return;
  }
  const p = progressDialog(tr("Fetching page details"));
  let done = 0;
  let ok = 0;
  await pool(
    targets,
    6,
    async (id) => {
      if (await enrich(id, force)) ok++;
      p.update(++done, targets.length, progressText(done, targets.length, ok));
    },
    p.cancelled,
  );
  p.close();
  toast(tr("Updated details for {0} of {1} bookmarks", ok, targets.length));
}

/** Bookmarks lacking a description or cover image. */
export function idsMissingMetadata(): string[] {
  return allBookmarks(state.lib.forest)
    .filter((i) => isWebUrl(i.node.url) && (!i.node.excerpt || looksUntitled(i.node)))
    .map((i) => i.node.id);
}

// ---------------------------------------------------------------------------
// Link checking
// ---------------------------------------------------------------------------

export async function checkLinksFor(ids: string[]): Promise<void> {
  if (!isTauri()) {
    toast(tr("Link checking needs the Leaflet app."));
    return;
  }
  const nodes = ids.map(getNode).filter((n): n is Node => !!n && n.type === "bookmark" && isWebUrl(n.url));
  if (!nodes.length) return toast(tr("No web links to check."));
  const p = progressDialog(tr("Checking links"));
  const results = new Map<string, boolean>();
  const BATCH = 24;
  for (let i = 0; i < nodes.length && !p.cancelled(); i += BATCH) {
    const batch = nodes.slice(i, i + BATCH);
    try {
      const statuses = await checkLinks(batch.map((n) => n.url));
      if (batch.length > 2 && looksOffline(statuses)) {
        toast(tr("There seems to be no connection, so the links were not checked."));
        break;
      }
      statuses.forEach((s, j) => results.set(batch[j].id, isDead(s, state.settings.linkRules)));
    } catch (e) {
      toast(tr("Link check failed: {0}", e));
      break;
    }
    const broken = [...results.values()].filter(Boolean).length;
    p.update(Math.min(i + BATCH, nodes.length), nodes.length, tr("{0} of {1} checked · {2} broken", ...[Math.min(i + BATCH, nodes.length), nodes.length, broken].map((n) => n.toLocaleString(locale()))));
  }
  p.close();
  if (!results.size) return;
  const checkedAt = nowSeconds();
  mutate(tr("Check links"), () => {
    for (const [id, broken] of results) {
      const n = getNode(id);
      if (!n) continue;
      n.checkedAt = checkedAt;
      if (broken) n.broken = true;
      else delete n.broken;
    }
  });
  const broken = [...results.values()].filter(Boolean).length;
  toast(broken ? trn(broken, "{0} broken link found — see “Broken links”", "{0} broken links found — see “Broken links”") : tr("All {0} links look healthy", results.size));
}

// ---------------------------------------------------------------------------
// Adding from URLs (paste / drop)
// ---------------------------------------------------------------------------

/** Add plain URLs to a folder, then fetch their details in the background. */
export function quickAddUrls(urls: string[], folderId: string | null): void {
  const nodes = urls.map((u) => makeBookmark(u, withScheme(u)));
  if (!nodes.length) return;
  addBookmarks(folderId, nodes, nodes.length > 1 ? tr("Add {0} links", nodes.length) : tr("Add link"));
  toast(nodes.length === 1 ? tr("Link saved") : tr("{0} links saved", nodes.length), { label: tr("Undo"), run: () => undo() });
  if (!isTauri()) return;
  const finish = async (id: string) => {
    if (state.settings.autoFetch) await enrich(id);
    await keepCopy(id);
  };
  void pool(nodes.map((n) => n.id), 4, finish, () => false);
}

// ---------------------------------------------------------------------------
// Files: open / import / export / linked-file sync
// ---------------------------------------------------------------------------

const IMPORT_EXTENSIONS = ["html", "htm", "json", "csv", "txt", "md", "enex"];

async function pickTextFile(): Promise<{ text: string; name: string; path?: string } | null> {
  if (isTauri()) {
    const selected = await openDialog({
      multiple: false,
      filters: [{ name: tr("Bookmarks (HTML, JSON, CSV, Evernote, text)"), extensions: IMPORT_EXTENSIONS }],
    });
    const path = Array.isArray(selected) ? selected[0] : selected;
    if (!path) return null;
    return { text: await readTextFile(path), name: path.split(/[\\/]/).pop() ?? path, path };
  }
  return new Promise((resolve) => {
    const input = h("input", { type: "file", accept: IMPORT_EXTENSIONS.map((e) => "." + e).join(",") });
    input.onchange = async () => {
      const file = input.files?.[0];
      resolve(file ? { text: await file.text(), name: file.name } : null);
    };
    input.click();
  });
}

function baseName(name: string): string {
  return name.replace(/\.[a-z0-9]+$/i, "") || tr("Imported");
}

/** Import a file's bookmarks into a new collection (non-destructive). */
export async function importFromFile(): Promise<void> {
  const picked = await pickTextFile();
  if (picked) importText(picked.text, picked.name);
}

export function importText(text: string, name: string, mode: "merge" | "replace" = "merge"): boolean {
  const result = importAny(text, name);
  if (!result || !result.forest.length) {
    toast(tr("No bookmarks found in that file."));
    return false;
  }
  const count = allBookmarks(result.forest).length;
  importForest(result.forest, mode, mode === "merge" ? `${baseName(name)} (${new Date().toLocaleDateString(locale())})` : name);
  if (mode === "replace" && result.trash) state.lib.trash = result.trash;
  toast(tr("Imported {0} bookmarks from {1}", count.toLocaleString(locale()), result.format), { label: tr("Undo"), run: () => undo() });
  return true;
}

/**
 * Open a Netscape file and link the library to it: the library is replaced by
 * the file's contents and every later change is written back (if enabled).
 */
export async function openAndLinkFile(): Promise<void> {
  const picked = await pickTextFile();
  if (!picked) return;
  if (
    state.lib.forest.length &&
    !(await confirmDialog(tr("Open & link file"), tr("Replace your library with “{0}” and keep that file in sync? You can undo this.", picked.name), { confirm: tr("Replace library") }))
  )
    return;
  if (importText(picked.text, picked.name, "replace") && picked.path && /\.html?$/i.test(picked.path)) {
    setLinkedFile(picked.path);
    state.fileDirty = false;
    notify();
  }
}

export async function saveToLinkedFile(chooseNew = false): Promise<void> {
  const html = serializeNetscape(state.lib.forest);
  if (!isTauri()) {
    downloadText(html, "bookmarks.html", "text/html");
    return;
  }
  let path = chooseNew ? null : state.linkedFile;
  if (!path) {
    path = await saveDialog({ defaultPath: "bookmarks.html", filters: [{ name: tr("Bookmarks (HTML)"), extensions: ["html"] }] });
    if (!path) return;
    setLinkedFile(path);
  }
  await writeTextFile(path, html);
  state.fileDirty = false;
  notify();
  toast(tr("Saved to {0}", path.split(/[\\/]/).pop()));
}

/** Called after autosave when a file is linked. */
export async function syncLinkedFile(): Promise<void> {
  if (!state.linkedFile || !isTauri()) return;
  await writeTextFile(state.linkedFile, serializeNetscape(state.lib.forest));
  state.fileDirty = false;
}

export function downloadText(text: string, filename: string, mime: string): void {
  const blob = new Blob([text], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = h("a", { href: url, download: filename });
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const plainName = (title: string): string => title.replace(/[^\p{L}\p{N}\- ]+/gu, "").trim();

/** Put the stored files of a collection, or of the whole library, in one ZIP file. */
export async function exportFiles(folderId: string | null, ids?: string[]): Promise<void> {
  const folder = folderId ? findById(state.lib.forest, folderId)?.node : null;
  const nodes = ids?.map(getNode).filter((n): n is Node => !!n) ?? (folder ? folder.children : state.lib.forest);
  const files = filesIn(nodes);
  if (!files.length) return toast(tr("There are no files to export."));
  const path = await saveDialog({ defaultPath: `${(folder && plainName(folder.title)) || "leaflet-files"}.zip`, filters: [{ name: "ZIP", extensions: ["zip"] }] });
  if (!path) return;
  const done = showToast(tr("Exporting files…"), undefined, 600_000);
  try {
    const count = await native<number>("export_files", { files, path });
    toast(count < files.length ? tr("{0} of {1} files exported. The others are not on this device.", count, files.length) : trn(count, "{0} file exported", "{0} files exported"));
  } catch (e) {
    toast(tr("Couldn't export the files: {0}", e));
  } finally {
    done();
  }
}

/** Export the whole library, one collection, or the given bookmarks. */
export async function exportLibrary(format: ExportFormat, folderId: string | null = null, page: Omit<ShareOptions, "title"> = {}, ids?: string[]): Promise<void> {
  const fmt = EXPORT_FORMATS.find((f) => f.id === format)!;
  const folder = folderId ? findById(state.lib.forest, folderId)?.node : null;
  const chosen = ids?.map(getNode).filter((n): n is Node => !!n);
  const lib = chosen ? { forest: chosen, trash: [] } : folder ? { forest: folder.children, trash: [] } : state.lib;
  const text = exportAs(format, lib, { title: folder?.title ?? tr("Bookmarks"), ...page });
  const stem = folder ? folder.title.replace(/[^\w\- ]+/g, "").trim() || "collection" : "leaflet-bookmarks";
  const filename = `${stem}.${fmt.ext}`;
  if (isTauri()) {
    const path = await saveDialog({ defaultPath: filename, filters: [{ name: fmt.label, extensions: [fmt.ext] }] });
    if (!path) return;
    await writeTextFile(path, text);
    toast(isAndroid() ? tr("Exported") : tr("Exported to {0}", path.split(/[\\/]/).pop()));
  } else {
    downloadText(text, filename, fmt.mime);
  }
}
