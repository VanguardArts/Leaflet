// Leaflet — application state, undoable mutations, and persistence.
//
// All changes to the library go through `mutate()`, which snapshots the
// library for undo, runs the change, schedules a save, and notifies the UI.

import type { Highlight, Library, Node } from "./model";
import {
  allBookmarks,
  cloneLibrary,
  containsNode,
  countNodes,
  findById,
  makeBookmark,
  makeFolder,
  makeId,
  normalizeTag,
  nowSeconds,
  removeNode,
  snapshotLibrary,
  walk,
} from "./model";
import { parseQuery, type Term } from "./search";
import { normalizeUrl } from "./urls";
import { viewKey, type SortMode, type View } from "./views";
import { LS_LEGACY_HTML, loadLibraryText, saveLibraryText, writeBackup } from "./backend";
import { parseJson, reassignIds, serializeJson } from "./formats";
import { parseNetscape } from "./parser";
import type { UpdateMode } from "./updater";
import { tr, trn } from "./i18n";
import type { LinkRules } from "./link-check";
import type { ReaderLook } from "./reader-look";

export type Layout = "list" | "cards" | "headlines" | "moodboard";
export type DropPosition = "before" | "inside" | "after";

export interface Settings {
  /** Load favicons and cover images from the bookmarked sites. */
  remoteImages: boolean;
  /** Fetch title/description/cover automatically when adding a link. */
  autoFetch: boolean;
  /** Write the linked Netscape file automatically after every change. */
  autoSyncFile: boolean;
  /** Ask before moving a collection to the trash. */
  confirmFolderDelete: boolean;
  /** Days items stay in the trash before being purged (0 = forever). */
  trashDays: number;
  /** How the desktop app updates itself. Opt-in: manual by default. */
  updateMode: UpdateMode;
  /** Let the browser extension talk to the app on this computer. */
  extension: boolean;
  /** Save a readable copy of every new bookmark. */
  autoArchive: boolean;
  /** Also keep the page with its own layout, images and fonts. */
  autoExact: boolean;
  /** Folder shared with other devices, or "" when sync is off. */
  syncFolder: string;
  /** What to call the folder: on Android `syncFolder` is not a readable path. */
  syncFolderName: string;
  /** Second place for the daily backup, or "". Desktop only. */
  backupFolder: string;
  /** Language of the interface, or "" for the one of the system. */
  language: string;
  /** How the reader shows pages and books; missing values are the usual ones. */
  reader: Partial<ReaderLook>;
  /** Which links count as broken. */
  linkRules: LinkRules;
  /** Check links again by itself after this many days (0 = never). */
  linkDays: number;
}

const SETTINGS_KEY = "leaflet.settings";
const UI_KEY = "leaflet.ui";
const LINKED_FILE_KEY = "leaflet.linkedFile";
const UNDO_LIMIT = 100;

const DEFAULT_SETTINGS: Settings = {
  remoteImages: true,
  autoFetch: true,
  autoSyncFile: true,
  confirmFolderDelete: true,
  trashDays: 30,
  updateMode: "manual",
  extension: true,
  autoArchive: true,
  autoExact: false,
  syncFolder: "",
  syncFolderName: "",
  backupFolder: "",
  language: "",
  reader: {},
  linkRules: "normal",
  linkDays: 0,
};

function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? { ...fallback, ...JSON.parse(raw) } : fallback;
  } catch {
    return fallback;
  }
}

/** What a view can leave out of each bookmark. */
export const DETAILS = ["cover", "icon", "desc", "tags", "domain", "path", "date"] as const;
export type Detail = (typeof DETAILS)[number];

export interface ViewLook {
  layout?: Layout;
  sort?: SortMode;
  hidden?: Detail[];
  /** Less space around each bookmark. */
  compact?: boolean;
}

interface UiPrefs {
  layout: Layout;
  sort: SortMode;
  hidden: Detail[];
  compact: boolean;
  includeNested: boolean;
  /** Widths the user chose by dragging, in pixels. */
  panels: { sidebar?: number; inspector?: number };
  /** Layout and order chosen for one collection, tag or saved search. */
  perView: Record<string, ViewLook>;
  inspectorOpen: boolean;
  expanded: string[];
  view: View;
}

const uiPrefs = readJson<UiPrefs>(UI_KEY, {
  layout: "list",
  sort: "manual",
  hidden: [],
  compact: false,
  includeNested: false,
  panels: {},
  perView: {},
  inspectorOpen: true,
  expanded: [],
  view: { kind: "all" },
});

export const state = {
  lib: { forest: [], trash: [] } as Library,
  view: uiPrefs.view as View,
  query: "",
  terms: [] as Term[],
  sort: uiPrefs.sort,
  layout: uiPrefs.layout,
  hidden: uiPrefs.hidden,
  compact: uiPrefs.compact,
  includeNested: uiPrefs.includeNested,
  inspectorOpen: uiPrefs.inspectorOpen,
  panels: uiPrefs.panels,
  expanded: new Set<string>(uiPrefs.expanded),
  /** Selected item ids in the main pane. */
  selection: new Set<string>(),
  /** Item shown in the inspector. */
  focusId: null as string | null,
  /** Anchor for shift-click range selection. */
  anchorId: null as string | null,
  settings: readJson<Settings>(SETTINGS_KEY, DEFAULT_SETTINGS),
  /** Netscape file the library is linked to (desktop only). */
  linkedFile: localStorage.getItem(LINKED_FILE_KEY) as string | null,
  /** True when the linked file is behind the library. */
  fileDirty: false,
  /** Text-search hits inside saved page copies: term → bookmark ids. */
  contentHits: new Map<string, Set<string>>() as Map<string, Set<string>>,
  /** Last persistence error, shown in the status bar. */
  saveError: null as string | null,
};

// ---------------------------------------------------------------------------
// Subscriptions
// ---------------------------------------------------------------------------

type Listener = () => void;
const listeners: Listener[] = [];
export function subscribe(fn: Listener): void {
  listeners.push(fn);
}
let notifyQueued = false;
/** Re-render on the next frame (coalesces bursts of changes). */
export function notify(): void {
  if (notifyQueued) return;
  notifyQueued = true;
  requestAnimationFrame(() => {
    notifyQueued = false;
    for (const l of listeners) l();
  });
}

/** Layout, order and details of every view that has none of its own. */
const usual: Required<ViewLook> = { layout: uiPrefs.layout, sort: uiPrefs.sort, hidden: uiPrefs.hidden, compact: uiPrefs.compact };
const perView = uiPrefs.perView;
const ownLook = (v: View): boolean => v.kind === "collection" || v.kind === "tag" || v.kind === "search";

/** Show the current view the way it was left. */
export function applyLook(): void {
  Object.assign(state, usual, ownLook(state.view) ? perView[viewKey(state.view)] : {});
}

/** Collections, tags and saved searches remember their own; the rest share one. */
export function setLook(look: ViewLook): void {
  if (ownLook(state.view)) {
    const key = viewKey(state.view);
    perView[key] = { ...perView[key], ...look };
  } else Object.assign(usual, look);
  Object.assign(state, look);
  saveUiPrefs();
  notify();
}

export const hasOwnLook = (v: View): boolean => !!perView[viewKey(v)];

export function resetLook(v: View): void {
  delete perView[viewKey(v)];
  applyLook();
  saveUiPrefs();
  notify();
}

export function saveUiPrefs(): void {
  const prefs: UiPrefs = {
    ...usual,
    perView,
    includeNested: state.includeNested,
    panels: state.panels,
    inspectorOpen: state.inspectorOpen,
    expanded: [...state.expanded],
    view: state.view,
  };
  try {
    localStorage.setItem(UI_KEY, JSON.stringify(prefs));
  } catch {
    /* non-fatal */
  }
}

export function saveSettings(): void {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(state.settings));
  } catch {
    /* non-fatal */
  }
}

export function setLinkedFile(path: string | null): void {
  state.linkedFile = path;
  if (path) localStorage.setItem(LINKED_FILE_KEY, path);
  else localStorage.removeItem(LINKED_FILE_KEY);
}

let contentSearchHook: ((terms: string[]) => void) | null = null;
/** Main wires the search inside saved page copies here. */
export function setContentSearchHook(fn: (terms: string[]) => void): void {
  contentSearchHook = fn;
}

export function setQuery(q: string): void {
  state.query = q;
  state.terms = parseQuery(q);
  state.contentHits = new Map();
  contentSearchHook?.(state.terms.filter((t) => t.field === "text").map((t) => t.value));
  notify();
}

// ---------------------------------------------------------------------------
// Undo / redo
// ---------------------------------------------------------------------------

interface Snapshot {
  /** Shares unchanged nodes with its neighbours: clone before use. */
  lib: Library;
  label: string;
}
const undoStack: Snapshot[] = [];
const redoStack: Snapshot[] = [];

export const canUndo = () => undoStack.length > 0;
export const canRedo = () => redoStack.length > 0;
export const undoLabel = () => undoStack[undoStack.length - 1]?.label;
export const redoLabel = () => redoStack[redoStack.length - 1]?.label;

/**
 * Run an undoable change. Return `false` from `fn` to signal "nothing
 * changed" (the snapshot is discarded).
 */
export function mutate(label: string, fn: (lib: Library) => void | boolean): boolean {
  const before = snapshotLibrary(state.lib, undoStack[undoStack.length - 1]?.lib);
  const result = fn(state.lib);
  if (result === false) return false;
  undoStack.push({ lib: before, label });
  if (undoStack.length > UNDO_LIMIT) undoStack.shift();
  redoStack.length = 0;
  changed();
  return true;
}

export function undo(): string | null {
  const snap = undoStack.pop();
  if (!snap) return null;
  redoStack.push({ lib: snapshotLibrary(state.lib, snap.lib), label: snap.label });
  state.lib = cloneLibrary(snap.lib);
  pruneSelection();
  changed();
  return snap.label;
}

export function redo(): string | null {
  const snap = redoStack.pop();
  if (!snap) return null;
  undoStack.push({ lib: snapshotLibrary(state.lib, snap.lib), label: snap.label });
  state.lib = cloneLibrary(snap.lib);
  pruneSelection();
  changed();
  return snap.label;
}

function pruneSelection(): void {
  const exists = (id: string) => !!findById(state.lib.forest, id) || state.lib.trash.some((t) => t.node.id === id);
  for (const id of [...state.selection]) if (!exists(id)) state.selection.delete(id);
  if (state.focusId && !exists(state.focusId)) state.focusId = null;
  if (state.view.kind === "collection" && !findById(state.lib.forest, state.view.id)) state.view = { kind: "all" };
}

// ---------------------------------------------------------------------------
// Persistence
// ---------------------------------------------------------------------------

let saveTimer: number | undefined;
let fileSyncHook: (() => Promise<void>) | null = null;

/** Main wires the "write linked Netscape file" routine here. */
export function setFileSyncHook(fn: () => Promise<void>): void {
  fileSyncHook = fn;
}

let version = 0;
/** Goes up with every change to the library. For caching derived data. */
export const libraryVersion = (): number => version;

/** Cache a value derived from the library until the library changes. */
export function derived<T>(compute: (lib: Library) => T): () => T {
  let at = -1;
  let from: Library | null = null;
  let value: T;
  return () => {
    if (at !== version || from !== state.lib) {
      value = compute(state.lib);
      at = version;
      from = state.lib;
    }
    return value;
  };
}

let silentTimer: number | undefined;
/** For background updates: many in a row cause one save and one render. */
function changedSoon(): void {
  if (silentTimer !== undefined) return;
  silentTimer = window.setTimeout(() => {
    silentTimer = undefined;
    changed();
  }, 250);
}

function changed(): void {
  version++;
  state.fileDirty = !!state.linkedFile;
  scheduleSave();
  notify();
}

function scheduleSave(): void {
  window.clearTimeout(saveTimer);
  saveTimer = window.setTimeout(() => void persistNow(), 400);
}

const BACKUP_KEY = "leaflet.backupElsewhere";

/** What happened to the last copy in the second backup folder. */
export const lastBackup = (): { day?: string; folder?: string; error?: string } => readJson(BACKUP_KEY, {});

/** Copy the library to the user's second backup folder, once a day. */
export async function backupElsewhere(force = false): Promise<void> {
  const folder = state.settings.backupFolder;
  const day = new Date().toISOString().slice(0, 10);
  const last = lastBackup();
  if (!folder || (!force && last.day === day && last.folder === folder && !last.error)) return;
  let error: string | undefined;
  try {
    await writeBackup(folder, serializeJson(state.lib));
  } catch (e) {
    error = String(e);
  }
  localStorage.setItem(BACKUP_KEY, JSON.stringify({ day: error ? last.day : day, folder, error }));
}

export async function persistNow(): Promise<void> {
  window.clearTimeout(saveTimer);
  if (loadFailed) return;
  try {
    await saveLibraryText(JSON.stringify({ format: "leaflet-library", version: 1, ...state.lib }));
    state.saveError = null;
    if (state.linkedFile && state.settings.autoSyncFile && fileSyncHook) await fileSyncHook();
    await backupElsewhere();
  } catch (e) {
    state.saveError = String(e);
    console.error("Leaflet: save failed", e);
  }
  notify();
}

/** Set when the stored library is unreadable, so that it is never overwritten. */
let loadFailed = false;
/** False while the stored library could not be read, so nothing may act on the empty one. */
export const libraryReadable = (): boolean => !loadFailed;

/** Load the library: JSON store first, then the legacy (≤0.3) HTML autosave. */
export async function loadLibrary(): Promise<void> {
  const text = await loadLibraryText();
  if (text) {
    const lib = parseJson(text);
    if (lib) {
      state.lib = lib;
      purgeOldTrash();
      version++;
      return;
    }
    loadFailed = true;
    state.saveError = tr("Your library file can't be read. Leaflet won't save over it. Restore a backup in Settings.");
    return;
  }
  try {
    const legacy = localStorage.getItem(LS_LEGACY_HTML);
    if (legacy) {
      state.lib = { forest: parseNetscape(legacy), trash: [] };
      scheduleSave();
    }
  } catch {
    /* ignore */
  }
}

function purgeOldTrash(): void {
  const days = state.settings.trashDays;
  if (!days) return;
  const cutoff = nowSeconds() - days * 86400;
  state.lib.trash = state.lib.trash.filter((t) => t.deletedAt >= cutoff);
}

/** Replace the library wholesale (e.g. restore a backup). Undoable. */
export function replaceLibrary(lib: Library, label: string): void {
  loadFailed = false;
  mutate(label, (l) => {
    l.forest = lib.forest;
    l.trash = lib.trash;
    l.searches = lib.searches;
  });
  state.selection.clear();
  state.focusId = null;
  pruneSelection();
}

// ---------------------------------------------------------------------------
// Lookup helpers
// ---------------------------------------------------------------------------

const nodeIndex = derived((lib) => {
  const index = new Map<string, Node>();
  walk(lib.forest, (n) => void index.set(n.id, n));
  return index;
});

export function getNode(id: string): Node | null {
  return nodeIndex().get(id) ?? findById(state.lib.forest, id)?.node ?? state.lib.trash.find((t) => t.node.id === id)?.node ?? null;
}

export function isInTrash(id: string): boolean {
  return state.lib.trash.some((t) => t.node.id === id);
}

/** Folder that new items should go into for the current view (null = root). */
export function currentFolderId(): string | null {
  return state.view.kind === "collection" ? state.view.id : null;
}

/** Find existing bookmarks with the same (normalized) URL. */
export function findDuplicatesOf(url: string, exceptId?: string): { node: Node; path: Node[] }[] {
  const key = normalizeUrl(url);
  return allBookmarks(state.lib.forest).filter((i) => i.node.id !== exceptId && normalizeUrl(i.node.url) === key);
}

function folderChildren(lib: Library, folderId: string | null): Node[] {
  if (!folderId) return lib.forest;
  const f = findById(lib.forest, folderId);
  return f && f.node.type === "folder" ? f.node.children : lib.forest;
}

// ---------------------------------------------------------------------------
// Mutations
// ---------------------------------------------------------------------------

export interface BookmarkInput {
  url: string;
  title?: string;
  note?: string;
  tags?: string[];
  favorite?: boolean;
  excerpt?: string;
  cover?: string;
  icon?: string;
  highlights?: Highlight[];
  remindAt?: number;
  file?: string;
}

export function addBookmark(folderId: string | null, input: BookmarkInput, atTop = true): Node {
  const b = makeBookmark(input.title?.trim() || input.url, input.url.trim());
  if (input.note) b.note = input.note;
  if (input.tags?.length) b.tags = input.tags;
  if (input.favorite) b.favorite = true;
  if (input.excerpt) b.excerpt = input.excerpt;
  if (input.cover) b.cover = input.cover;
  if (input.icon) b.icon = input.icon;
  if (input.highlights?.length) b.highlights = input.highlights;
  if (input.remindAt) b.remindAt = input.remindAt;
  if (input.file) b.file = input.file;
  mutate(tr("Add bookmark"), (lib) => {
    const arr = folderChildren(lib, folderId);
    if (atTop) {
      // New bookmarks go above existing bookmarks but below sub-collections.
      const firstBookmark = arr.findIndex((n) => n.type === "bookmark");
      arr.splice(firstBookmark < 0 ? arr.length : firstBookmark, 0, b);
    } else arr.push(b);
  });
  return b;
}

export function addBookmarks(folderId: string | null, nodes: Node[], label = tr("Add bookmarks")): void {
  if (!nodes.length) return;
  mutate(label, (lib) => {
    folderChildren(lib, folderId).push(...nodes);
  });
}

export function addFolder(parentId: string | null, title = tr("New collection")): Node {
  const f = makeFolder(title);
  mutate(tr("New collection"), (lib) => {
    const arr = folderChildren(lib, parentId);
    // Collections are listed before loose bookmarks.
    const firstBookmark = arr.findIndex((n) => n.type === "bookmark");
    arr.splice(firstBookmark < 0 ? arr.length : firstBookmark, 0, f);
  });
  if (parentId) state.expanded.add(parentId);
  return f;
}

export type NodePatch = Partial<Pick<Node, "title" | "url" | "note" | "tags" | "favorite" | "excerpt" | "cover" | "icon" | "color" | "broken" | "checkedAt" | "lastVisit" | "emoji" | "highlights" | "remindAt" | "archivedAt" | "file">>;

export function updateNode(id: string, patch: NodePatch, label = tr("Edit")): boolean {
  return mutate(label, () => {
    const node = getNode(id);
    if (!node) return false;
    let changedAny = false;
    for (const [k, v] of Object.entries(patch) as [keyof NodePatch, any][]) {
      const cur = node[k];
      const same = Array.isArray(v) && Array.isArray(cur) ? JSON.stringify(v) === JSON.stringify(cur) : cur === v;
      if (same) continue;
      if (v === undefined || v === "" || (Array.isArray(v) && v.length === 0) || v === false) delete node[k];
      else (node as any)[k] = v;
      changedAny = true;
    }
    if (!changedAny) return false;
    node.lastModified = nowSeconds();
  });
}

/** Record a visit without creating an undo step. */
export function touchVisit(id: string): void {
  const node = getNode(id);
  if (!node) return;
  node.lastVisit = nowSeconds();
  changed();
}

/** Apply a (non-undoable) metadata patch — used by background fetchers. */
export function patchSilently(id: string, patch: NodePatch): void {
  const node = getNode(id);
  if (!node) return;
  Object.assign(node, patch);
  changedSoon();
}

/** Move nodes to the trash (remembering where they came from). */
export function trashNodes(ids: string[]): number {
  let count = 0;
  mutate(ids.length > 1 ? tr("Delete {0} items", ids.length) : tr("Delete"), (lib) => {
    for (const id of ids) {
      const found = findById(lib.forest, id);
      if (!found) continue;
      removeNode(lib.forest, id);
      lib.trash.push({ node: found.node, parentId: found.parentNode?.id ?? null, deletedAt: nowSeconds() });
      count++;
    }
    if (!count) return false;
  });
  for (const id of ids) state.selection.delete(id);
  if (state.focusId && ids.includes(state.focusId)) state.focusId = null;
  if (state.view.kind === "collection" && !findById(state.lib.forest, state.view.id)) state.view = { kind: "all" };
  return count;
}

export function restoreFromTrash(ids: string[]): void {
  mutate(tr("Restore"), (lib) => {
    const set = new Set(ids);
    const restoring = lib.trash.filter((t) => set.has(t.node.id));
    if (!restoring.length) return false;
    lib.trash = lib.trash.filter((t) => !set.has(t.node.id));
    for (const t of restoring) folderChildren(lib, t.parentId && findById(lib.forest, t.parentId) ? t.parentId : null).push(t.node);
  });
  for (const id of ids) state.selection.delete(id);
}

export function deleteForever(ids: string[]): void {
  mutate(tr("Delete permanently"), (lib) => {
    const set = new Set(ids);
    const before = lib.trash.length;
    lib.trash = lib.trash.filter((t) => !set.has(t.node.id));
    if (lib.trash.length === before) return false;
  });
  for (const id of ids) state.selection.delete(id);
  if (state.focusId && ids.includes(state.focusId)) state.focusId = null;
}

export function emptyTrash(): void {
  mutate(tr("Empty trash"), (lib) => {
    if (!lib.trash.length) return false;
    lib.trash = [];
  });
  state.selection.clear();
  state.focusId = null;
}

/** Move nodes into a folder (null = root), appended at the end (or `index`). */
export function moveInto(ids: string[], folderId: string | null, index?: number): number {
  let moved = 0;
  mutate(ids.length > 1 ? trn(ids.length, "Move {0} item", "Move {0} items") : tr("Move"), (lib) => {
    const target = folderId ? findById(lib.forest, folderId)?.node : null;
    if (folderId && (!target || target.type !== "folder")) return false;
    const nodes: Node[] = [];
    for (const id of ids) {
      if (id === folderId) continue;
      const found = findById(lib.forest, id);
      if (!found) continue;
      if (target && found.node.type === "folder" && containsNode(found.node, target.id)) continue;
      removeNode(lib.forest, id);
      nodes.push(found.node);
    }
    if (!nodes.length) return false;
    const arr = target ? target.children : lib.forest;
    arr.splice(index ?? arr.length, 0, ...nodes);
    moved = nodes.length;
  });
  if (folderId) state.expanded.add(folderId);
  return moved;
}

/** Drag-and-drop placement relative to another node (tree semantics). */
export function moveRelative(ids: string[], targetId: string, position: DropPosition): void {
  mutate(tr("Move"), (lib) => {
    const nodes: Node[] = [];
    for (const id of ids) {
      if (id === targetId) continue;
      const found = findById(lib.forest, id);
      if (!found) continue;
      if (found.node.type === "folder" && containsNode(found.node, targetId)) continue;
      removeNode(lib.forest, id);
      nodes.push(found.node);
    }
    if (!nodes.length) return false;
    const target = findById(lib.forest, targetId);
    if (!target) {
      lib.forest.push(...nodes);
    } else if (position === "inside" && target.node.type === "folder") {
      target.node.children.push(...nodes);
      state.expanded.add(target.node.id);
    } else {
      const index = position === "before" ? target.index : target.index + 1;
      target.parent.splice(index, 0, ...nodes);
    }
  });
}

export function setFavorite(ids: string[], value: boolean): void {
  mutate(value ? tr("Add to favorites") : tr("Remove from favorites"), () => {
    let any = false;
    for (const id of ids) {
      const n = getNode(id);
      if (!n || n.type !== "bookmark" || !!n.favorite === value) continue;
      if (value) n.favorite = true;
      else delete n.favorite;
      any = true;
    }
    return any;
  });
}

export function addTagsTo(ids: string[], tags: string[]): void {
  mutate(tr("Add tags"), () => {
    let any = false;
    for (const id of ids) {
      const n = getNode(id);
      if (!n || n.type !== "bookmark") continue;
      const cur = n.tags ?? [];
      const next = [...cur, ...tags.filter((t) => !cur.includes(t))];
      if (next.length !== cur.length) {
        n.tags = next;
        any = true;
      }
    }
    return any;
  });
}

export function removeTagFrom(ids: string[], tag: string): void {
  mutate(tr("Remove tag"), () => {
    let any = false;
    for (const id of ids) {
      const n = getNode(id);
      if (!n?.tags?.includes(tag)) continue;
      n.tags = n.tags.filter((t) => t !== tag);
      if (!n.tags.length) delete n.tags;
      any = true;
    }
    return any;
  });
}

/** Rename a tag everywhere, with its sub-tags (merging into existing tags). */
export function renameTag(from: string, toRaw: string): void {
  const to = normalizeTag(toRaw);
  if (!to || to === from) return;
  const swap = (t: string) => (t === from ? to : t.startsWith(from + "/") ? to + t.slice(from.length) : t);
  mutate(tr("Rename #{0}", from), (lib) => {
    let any = false;
    walk(lib.forest, (n) => {
      if (!n.tags?.some((t) => swap(t) !== t)) return;
      n.tags = [...new Set(n.tags.map(swap))];
      any = true;
    });
    return any;
  });
  if (state.view.kind === "tag") state.view = { kind: "tag", tag: swap(state.view.tag) };
}

/** Delete a tag and its sub-tags from every bookmark. */
export function deleteTag(tag: string): void {
  const gone = (t: string) => t === tag || t.startsWith(tag + "/");
  mutate(tr("Delete #{0}", tag), (lib) => {
    let any = false;
    walk(lib.forest, (n) => {
      if (!n.tags?.some(gone)) return;
      n.tags = n.tags.filter((t) => !gone(t));
      if (!n.tags.length) delete n.tags;
      any = true;
    });
    return any;
  });
  if (state.view.kind === "tag" && gone(state.view.tag)) state.view = { kind: "all" };
}

// ---------------------------------------------------------------------------
// Highlights & saved searches
// ---------------------------------------------------------------------------

export function addHighlight(id: string, input: { text: string; color?: Highlight["color"]; note?: string; page?: number }): Highlight | null {
  const text = input.text.replace(/\s+/g, " ").trim().slice(0, 5000);
  const node = getNode(id);
  if (!node || node.type !== "bookmark" || !text) return null;
  const same = node.highlights?.find((x) => x.text === text && x.page === input.page);
  if (same) return same;
  const hl: Highlight = { id: makeId(), text, color: input.color ?? "yellow", created: nowSeconds() };
  if (input.note?.trim()) hl.note = input.note.trim();
  if (input.page) hl.page = input.page;
  updateNode(id, { highlights: [...(node.highlights ?? []), hl] }, tr("Save highlight"));
  return hl;
}

export function updateHighlight(id: string, highlightId: string, patch: Partial<Pick<Highlight, "color" | "note">>): void {
  const next = (getNode(id)?.highlights ?? []).map((x) => {
    if (x.id !== highlightId) return x;
    const y = { ...x, ...patch };
    if (!y.note) delete y.note;
    return y;
  });
  updateNode(id, { highlights: next }, tr("Edit highlight"));
}

export function removeHighlight(id: string, highlightId: string): void {
  updateNode(id, { highlights: (getNode(id)?.highlights ?? []).filter((x) => x.id !== highlightId) }, tr("Delete highlight"));
}

export function saveSearch(name: string, query: string): void {
  mutate(tr("Save search"), (lib) => {
    lib.searches = [...(lib.searches ?? []).filter((s) => s.name !== name), { id: makeId(), name, query }];
  });
}

export function deleteSearch(id: string): void {
  mutate(tr("Delete saved search"), (lib) => {
    if (!lib.searches?.some((s) => s.id === id)) return false;
    lib.searches = lib.searches.filter((s) => s.id !== id);
  });
}

/** Replace the library with a merged copy from another device. Not undoable. */
export function adoptLibrary(lib: Library): void {
  state.lib = lib;
  undoStack.length = 0;
  redoStack.length = 0;
  pruneSelection();
  changed();
}

/**
 * Merge duplicate bookmarks: for each normalized URL keep the oldest copy,
 * fold in the others' tags / notes / favorite flag, and trash the rest.
 * Returns the number of bookmarks removed.
 */
export function mergeDuplicates(): number {
  let removed = 0;
  mutate(tr("Merge duplicates"), (lib) => {
    const groups = new Map<string, { node: Node; parentId: string | null }[]>();
    const visit = (nodes: Node[], parentId: string | null) => {
      for (const n of nodes) {
        if (n.type === "folder") visit(n.children, n.id);
        else {
          const k = normalizeUrl(n.url);
          const g = groups.get(k) ?? [];
          g.push({ node: n, parentId });
          groups.set(k, g);
        }
      }
    };
    visit(lib.forest, null);
    for (const group of groups.values()) {
      if (group.length < 2) continue;
      group.sort((a, b) => (a.node.addDate ?? Infinity) - (b.node.addDate ?? Infinity));
      const keep = group[0].node;
      for (const { node, parentId } of group.slice(1)) {
        if (node.tags?.length) keep.tags = [...new Set([...(keep.tags ?? []), ...node.tags])];
        if (node.note && node.note !== keep.note) keep.note = keep.note ? `${keep.note}\n\n${node.note}` : node.note;
        if (node.favorite) keep.favorite = true;
        if (node.highlights?.length) keep.highlights = [...(keep.highlights ?? []), ...node.highlights];
        if (node.remindAt && !keep.remindAt) keep.remindAt = node.remindAt;
        for (const k of ["excerpt", "cover", "icon"] as const) if (!keep[k] && node[k]) keep[k] = node[k];
        removeNode(lib.forest, node.id);
        lib.trash.push({ node, parentId, deletedAt: nowSeconds() });
        removed++;
      }
    }
    if (!removed) return false;
  });
  return removed;
}

/** Move everything in one collection into another and remove the first. */
export function mergeFolder(fromId: string, intoId: string): boolean {
  const done = mutate(tr("Merge collections"), (lib) => {
    const from = findById(lib.forest, fromId)?.node;
    const into = findById(lib.forest, intoId)?.node;
    if (!from || !into || from === into || from.type !== "folder" || into.type !== "folder" || containsNode(from, intoId)) return false;
    removeNode(lib.forest, fromId);
    into.children.push(...from.children);
    if (from.note && from.note !== into.note) into.note = into.note ? `${into.note}\n\n${from.note}` : from.note;
  });
  if (done && state.view.kind === "collection" && state.view.id === fromId) state.view = { kind: "collection", id: intoId };
  return done;
}

/** Trash collections that hold no bookmarks at any depth. Returns how many. */
export function trashEmptyFolders(): number {
  let removed = 0;
  mutate(tr("Delete empty collections"), (lib) => {
    const visit = (nodes: Node[], parentId: string | null) => {
      for (const n of [...nodes]) {
        if (n.type !== "folder") continue;
        const inside = countNodes(n.children);
        if (inside.bookmarks) visit(n.children, n.id);
        else {
          nodes.splice(nodes.indexOf(n), 1);
          lib.trash.push({ node: n, parentId, deletedAt: nowSeconds() });
          removed += 1 + inside.folders;
        }
      }
    };
    visit(lib.forest, null);
    return removed > 0;
  });
  if (state.view.kind === "collection" && !findById(state.lib.forest, state.view.id)) state.view = { kind: "all" };
  return removed;
}

/** Sort collections by name at every level. Bookmarks keep their order. */
export function sortAllFolders(): void {
  mutate(tr("Sort collections"), (lib) => {
    const visit = (nodes: Node[]) => {
      const folders = nodes.filter((n) => n.type === "folder").sort((a, b) => a.title.localeCompare(b.title, undefined, { numeric: true }));
      nodes.splice(0, nodes.length, ...folders, ...nodes.filter((n) => n.type !== "folder"));
      folders.forEach((f) => visit(f.children));
    };
    visit(lib.forest);
  });
}

/** Sort a folder's direct children (collections first). */
export function sortFolder(folderId: string | null, mode: "title" | "newest" | "domain"): void {
  mutate(tr("Sort collection"), (lib) => {
    const arr = folderChildren(lib, folderId);
    const key = (n: Node) => n.title.toLocaleLowerCase();
    arr.sort((a, b) => {
      if (a.type !== b.type) return a.type === "folder" ? -1 : 1;
      if (mode === "newest") return (b.addDate ?? 0) - (a.addDate ?? 0);
      if (mode === "domain") return (a.url || "").localeCompare(b.url || "") || key(a).localeCompare(key(b));
      return key(a).localeCompare(key(b));
    });
  });
}

/**
 * Import a forest. "merge" places it inside a new collection named after the
 * source; "replace" swaps the whole library (undoable).
 */
export function importForest(forest: Node[], mode: "merge" | "replace" | "here", sourceName: string): void {
  reassignIds(forest, makeId);
  if (mode === "replace") {
    mutate(tr("Open {0}", sourceName), (lib) => {
      lib.forest = forest;
    });
    state.selection.clear();
    state.focusId = null;
    state.view = { kind: "all" };
    state.expanded = new Set(forest.filter((n) => n.type === "folder").map((n) => n.id));
    return;
  }
  if (mode === "here") {
    addBookmarks(currentFolderId(), forest, tr("Import {0}", sourceName));
    return;
  }
  const folder = makeFolder(sourceName);
  folder.children = forest;
  mutate(tr("Import {0}", sourceName), (lib) => {
    lib.forest.push(folder);
  });
  state.expanded.add(folder.id);
  state.view = { kind: "collection", id: folder.id };
}
