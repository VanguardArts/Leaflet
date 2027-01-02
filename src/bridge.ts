// Leaflet — answers the browser extension (see src-tauri/src/bridge.rs for
// the connection itself and who may use it).

import { listen } from "@tauri-apps/api/event";
import { enrich } from "./actions";
import { isAndroid, isTauri, native } from "./backend";
import { containsNode, makeBookmark, makeFolder, normalizeTag, parseTags, tagCounts, tagTotals, HIGHLIGHT_COLORS, countNodes, type Highlight, type Node, findById } from "./model";
import { answerMcp } from "./mcp";
import { contentHits, keepCopy } from "./pages";
import { TRANSCRIPT_ID } from "./page-copy";
import { matchNode, parseQuery } from "./search";
import {
  addBookmark,
  addBookmarks,
  addFolder,
  addHighlight,
  addTagsTo,
  deleteTag,
  findDuplicatesOf,
  getNode,
  importForest,
  isInTrash,
  mergeFolder,
  moveInto,
  notify,
  removeHighlight,
  removeTagFrom,
  renameTag,
  setFavorite,
  state,
  trashNodes,
  updateHighlight,
  updateNode,
} from "./store";
import { suggestFor } from "./suggest";
import { confirmDialog } from "./ui";
import { domainOf, isWebUrl, normalizeUrl } from "./urls";
import { folderOptions } from "./dialogs";
import { allBookmarks } from "./model";
import { locale, tr } from "./i18n";

type Params = Record<string, any>;

const str = (v: unknown, max = 2000): string => (typeof v === "string" ? v.trim().slice(0, max) : "");
const optional = (v: unknown, max?: number): string | undefined => str(v, max) || undefined;
const color = (v: unknown): Highlight["color"] => (HIGHLIGHT_COLORS.includes(v as any) ? (v as Highlight["color"]) : "yellow");

function webUrl(v: unknown): string {
  const url = str(v, 8000);
  if (!isWebUrl(url) || !/^https?:/i.test(url)) throw new Error("Only web pages can be saved");
  return url;
}

function webImage(v: unknown): string | undefined {
  const s = str(v, 4000);
  return /^https?:\/\//i.test(s) ? s : undefined;
}

const summary = (n: Node) => ({
  id: n.id,
  url: n.url,
  title: n.title,
  note: n.note ?? "",
  tags: n.tags ?? [],
  favorite: !!n.favorite,
  folderId: findById(state.lib.forest, n.id)?.parentNode?.id ?? null,
  highlights: n.highlights ?? [],
  remindAt: n.remindAt ?? null,
  archivedAt: n.archivedAt ?? null,
  addDate: n.addDate ?? null,
});

const byUrl = (url: string): Node | null => findDuplicatesOf(url)[0]?.node ?? null;

function existing(id: unknown): Node {
  const n = getNode(str(id));
  if (!n || n.type !== "bookmark" || isInTrash(n.id)) throw new Error("That bookmark is no longer in Leaflet");
  return n;
}

function folder(id: unknown): string | null {
  const n = typeof id === "string" ? getNode(id) : null;
  return n?.type === "folder" && !isInTrash(n.id) ? n.id : null;
}

function collection(id: unknown): Node {
  const at = folder(id);
  if (!at) throw new Error("There is no collection with that id");
  return getNode(at)!;
}

function usedTag(v: unknown): string {
  const tag = normalizeTag(str(v, 100));
  if (!tag || !tagTotals(state.lib.forest).has(tag)) throw new Error("There is no such tag");
  return tag;
}

function highlightOf(p: Params): { id: string; highlightId: string } {
  const n = existing(p.id);
  const highlightId = str(p.highlightId);
  if (!n.highlights?.some((x) => x.id === highlightId)) throw new Error("There is no highlight with that id");
  return { id: n.id, highlightId };
}

/** Seconds since 1970, or a date as text, which is in the user's own time zone. Nothing removes it. */
function when(v: unknown): number | undefined {
  const s = str(v, 40);
  if (!s) return Number(v) > 0 ? Math.floor(Number(v)) : undefined;
  const ms = Date.parse(/^\d{4}-\d\d-\d\d$/.test(s) ? `${s}T09:00` : s);
  if (Number.isNaN(ms)) throw new Error("The reminder must be a date such as 2026-01-31T09:00");
  return Math.floor(ms / 1000);
}

/** A copy is worth replacing when the new one has the transcript of a video. */
const worthCopying = (n: Node, p: Params): boolean => !n.file && (!n.archivedAt || !!htmlOf(p)?.includes(`id="${TRANSCRIPT_ID}"`));

/** The page as the browser had it, when the extension sent it. */
const htmlOf = (p: Params): string | undefined => (typeof p.html === "string" && p.html ? p.html : undefined);

function create(p: Params, tags: string[]): Node {
  const url = webUrl(p.url);
  const node = addBookmark(folder(p.folderId), {
    url,
    title: optional(p.title, 500),
    note: optional(p.note, 20_000),
    tags,
    favorite: !!p.favorite,
    excerpt: optional(p.excerpt),
    cover: webImage(p.cover),
    icon: webImage(p.icon),
    remindAt: when(p.remindAt),
  });
  if (state.settings.autoFetch && (!node.excerpt || !node.cover)) void enrich(node.id);
  void keepCopy(node.id, htmlOf(p));
  return node;
}

/** Import into a new collection without taking the user away from their view. */
function quietImport(nodes: Node[], title: string): void {
  const view = state.view;
  importForest(nodes, "merge", title);
  state.view = view;
  notify();
}

const TEXT_PART = 50_000;

const range = (p: Params, usual: number) => ({
  limit: Math.min(200, Math.max(1, Math.floor(Number(p.limit)) || usual)),
  offset: Math.max(0, Math.floor(Number(p.offset)) || 0),
});

const tagList = (v: unknown): string[] => parseTags((Array.isArray(v) ? v : []).map((t) => str(t, 100)).join(","));

/** Bookmarks read from the browser, as plain data. */
function browserTree(raw: unknown, depth = 0): Node[] {
  if (!Array.isArray(raw) || depth > 40) return [];
  const out: Node[] = [];
  for (const x of raw) {
    if (!x || typeof x !== "object") continue;
    const added = Number(x.dateAdded) > 0 ? Math.floor(Number(x.dateAdded) / 1000) : undefined;
    if (Array.isArray(x.children)) {
      const f = makeFolder(str(x.title, 500) || "Untitled");
      f.children = browserTree(x.children, depth + 1);
      if (added) f.addDate = added;
      if (f.children.length) out.push(f);
    } else if (/^https?:/i.test(str(x.url))) {
      const b = makeBookmark(str(x.title, 500) || str(x.url, 8000), str(x.url, 8000));
      if (added) b.addDate = added;
      out.push(b);
    }
  }
  return out;
}

const methods: Record<string, (p: Params) => unknown> = {
  info: () => ({
    collections: folderOptions().map((o) => ({ id: o.id, label: o.label, title: o.label.split(" / ").pop(), depth: o.depth })),
    tags: [...tagCounts(state.lib.forest)].sort((a, b) => b[1] - a[1]).map(([t]) => t).slice(0, 2000),
    archive: state.settings.autoArchive,
    exact: state.settings.autoExact,
  }),
  lookup: (p) => {
    const n = byUrl(str(p.url, 8000));
    return { bookmark: n ? summary(n) : null };
  },
  suggest: (p) => suggestFor(state.lib, str(p.url, 8000), str(p.title)),
  save: (p) => {
    if (!p.id) {
      const n = byUrl(webUrl(p.url)) ?? null;
      if (!n) return { bookmark: summary(create(p, tagList(p.tags))), created: true };
      // Saving a page again with one click must not undo what was written here.
      if (p.quick) {
        if (worthCopying(n, p)) void keepCopy(n.id, htmlOf(p));
        return { bookmark: summary(n), created: false };
      }
      p.id = n.id;
    }
    const n = existing(p.id);
    updateNode(n.id, {
      ...(typeof p.title === "string" && p.title.trim() ? { title: str(p.title, 500) } : {}),
      ...(typeof p.note === "string" ? { note: str(p.note, 20_000) } : {}),
      ...(Array.isArray(p.tags) ? { tags: tagList(p.tags) } : {}),
      ...(typeof p.favorite === "boolean" ? { favorite: p.favorite } : {}),
      ...(p.remindAt !== undefined ? { remindAt: when(p.remindAt) } : {}),
    });
    const at = findById(state.lib.forest, n.id)?.parentNode?.id ?? null;
    if (p.folderId !== undefined && folder(p.folderId) !== at) moveInto([n.id], folder(p.folderId));
    if (worthCopying(n, p)) void keepCopy(n.id, htmlOf(p));
    return { bookmark: summary(existing(n.id)), created: false };
  },
  /** Several links at once, such as every open tab. Saved ones are skipped. */
  saveMany: (p) => {
    const seen = new Set(allBookmarks(state.lib.forest).map((i) => normalizeUrl(i.node.url)));
    const nodes: Node[] = [];
    const tags = tagList(p.tags);
    for (const x of (Array.isArray(p.items) ? p.items : []).slice(0, 1000)) {
      const url = str(x?.url, 8000);
      if (!/^https?:/i.test(url) || seen.has(normalizeUrl(url))) continue;
      seen.add(normalizeUrl(url));
      const b = makeBookmark(str(x.title, 500) || url, url);
      if (tags.length) b.tags = [...tags];
      nodes.push(b);
    }
    if (!nodes.length) return { saved: 0 };
    const title = str(p.collection, 200) || "Open tabs";
    const same = state.lib.forest.find((n) => n.type === "folder" && n.title === title);
    if (same) addBookmarks(same.id, nodes, "Save open tabs");
    else quietImport(nodes, title);
    return { saved: nodes.length };
  },
  highlight: (p) => {
    const n = (p.id ? existing(p.id) : byUrl(webUrl(p.url))) ?? create(p, []);
    const hl = addHighlight(n.id, { text: str(p.text, 5000), color: color(p.color), note: optional(p.note, 5000) });
    if (!hl) throw new Error("Select some text first");
    return { bookmark: summary(existing(n.id)), highlight: hl };
  },
  updateHighlight: (p) => {
    const { id, highlightId } = highlightOf(p);
    updateHighlight(id, highlightId, {
      ...(p.color ? { color: color(p.color) } : {}),
      ...(typeof p.note === "string" ? { note: str(p.note, 5000) } : {}),
    });
    return { bookmark: summary(existing(p.id)) };
  },
  removeHighlight: (p) => {
    const { id, highlightId } = highlightOf(p);
    removeHighlight(id, highlightId);
    return { bookmark: summary(existing(p.id)) };
  },
  remove: (p) => ({ removed: trashNodes([existing(p.id).id]) }),
  updateMany: (p) => {
    const ids = [...new Set((Array.isArray(p.ids) ? p.ids : []).slice(0, 500).map((id) => existing(id).id))];
    if (!ids.length) throw new Error("Give the ids of the bookmarks");
    const at = p.folderId ? collection(p.folderId).id : null;
    const add = tagList(p.addTags);
    if (add.length) addTagsTo(ids, add);
    for (const t of tagList(p.removeTags)) removeTagFrom(ids, t);
    if (typeof p.favorite === "boolean") setFavorite(ids, p.favorite);
    const away = ids.filter((id) => (findById(state.lib.forest, id)?.parentNode?.id ?? null) !== at);
    if (p.folderId !== undefined && away.length) moveInto(away, at);
    return { bookmarks: ids.length };
  },
  updateCollection: (p) => {
    const f = collection(p.id);
    const parent = p.parentId ? collection(p.parentId).id : null;
    if (parent && containsNode(f, parent)) throw new Error("A collection can't be put inside itself");
    updateNode(f.id, { ...(str(p.title) ? { title: str(p.title, 200) } : {}), ...(typeof p.note === "string" ? { note: str(p.note, 20_000) } : {}) });
    if (p.parentId !== undefined && parent !== (findById(state.lib.forest, f.id)?.parentNode?.id ?? null)) moveInto([f.id], parent);
    return { id: f.id, title: getNode(f.id)!.title };
  },
  mergeCollections: (p) => {
    if (!mergeFolder(collection(p.id).id, collection(p.intoId).id)) throw new Error("A collection can't be merged into itself or a collection inside it");
    return { id: p.intoId };
  },
  removeCollection: (p) => {
    const f = collection(p.id);
    const { bookmarks } = countNodes(f.children);
    trashNodes([f.id]);
    return { removedBookmarks: bookmarks };
  },
  renameTag: (p) => {
    const tag = usedTag(p.tag);
    const to = normalizeTag(str(p.to, 100));
    if (!to) throw new Error("Give the new name");
    renameTag(tag, to);
    return { tag: to };
  },
  deleteTag: (p) => {
    const tag = usedTag(p.tag);
    deleteTag(tag);
    return { deleted: tag };
  },
  search: async (p) => {
    const terms = parseQuery(str(p.query, 500));
    const inside = await contentHits(terms.filter((t) => t.field === "text").map((t) => t.value));
    const { limit, offset } = range(p, 20);
    const more = limit + offset;
    const hits: ReturnType<typeof summary>[] = [];
    if (terms.length) {
      for (const { node, path } of allBookmarks(state.lib.forest)) {
        if (!matchNode(node, terms, { path, contentHits: inside })) continue;
        hits.push(summary(node));
        if (hits.length >= more) break;
      }
    }
    return { results: hits.slice(offset).map((x) => ({ ...x, domain: domainOf(x.url) })) };
  },
  /** Bookmarks of a collection and its sub-collections, newest first. */
  list: (p) => {
    const at = p.folderId ? folder(p.folderId) : null;
    if (p.folderId && !at) throw new Error("There is no collection with that id");
    const all = allBookmarks(at ? getNode(at)!.children : state.lib.forest).map((i) => i.node);
    const { limit, offset } = range(p, 50);
    all.sort((a, b) => (b.addDate ?? 0) - (a.addDate ?? 0));
    return { total: all.length, results: all.slice(offset, offset + limit).map((n) => summary(n)) };
  },
  get: async (p) => {
    const n = existing(p.id);
    const bookmark = { ...summary(n), excerpt: n.excerpt ?? "", file: n.file ?? null };
    if (!p.text) return { bookmark };
    const raw = isTauri() ? await native<string | null>("read_page", { id: n.id }) : null;
    const full = raw ? String(JSON.parse(raw).text ?? "") : "";
    const start = Math.max(0, Math.floor(Number(p.offset) || 0));
    return { bookmark, text: full.slice(start, start + TEXT_PART), textLength: full.length };
  },
  createCollection: (p) => {
    const title = str(p.title, 200);
    if (!title) throw new Error("Give the collection a name");
    const parent = p.parentId ? folder(p.parentId) : null;
    if (p.parentId && !parent) throw new Error("There is no collection with that id");
    return { id: addFolder(parent, title).id, title };
  },
  mcp: (p) =>
    answerMcp(p.message, p.readOnly !== false, async (method, args) => {
      if (args.folderId && !folder(args.folderId)) return { error: "There is no collection with that id" };
      return handleCall(method, args);
    }),
  importBookmarks: (p) => {
    const forest = browserTree(p.tree);
    const count = countNodes(forest).bookmarks;
    if (count) quietImport(forest, `${str(p.name, 60) || "Browser"} bookmarks (${new Date().toLocaleDateString(locale())})`);
    return { imported: count };
  },
  pair: async (p) => ({
    result: await confirmDialog(tr("Connect a browser"), `${tr("{0} wants to connect to Leaflet. It will be able to read and change your bookmarks.", str(p.name, 60))}\n\n${tr("Only allow it if you just asked for this and the extension shows the code {0}.", str(p.code, 6))}`, { confirm: tr("Allow") }),
  }),
};

export async function handleCall(method: string, params: unknown): Promise<unknown> {
  const fn = Object.prototype.hasOwnProperty.call(methods, method) ? methods[method] : null;
  if (!fn) return { error: "unknown method" };
  try {
    return await fn((params && typeof params === "object" ? { ...(params as object) } : {}) as Params);
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e) };
  }
}

export const bridgeStatus = { port: null as number | null, error: null as string | null };

export async function applyBridgeSetting(): Promise<void> {
  if (!isTauri()) return;
  try {
    if (state.settings.extension) bridgeStatus.port = await native<number>("bridge_start");
    else {
      await native("bridge_stop");
      bridgeStatus.port = null;
    }
    bridgeStatus.error = null;
  } catch (e) {
    bridgeStatus.port = null;
    bridgeStatus.error = String(e);
  }
  notify();
}

export async function initBridge(): Promise<void> {
  if (!isTauri() || isAndroid()) return;
  await listen<{ id: number; method: string; params: unknown }>("bridge-call", async ({ payload }) => {
    const reply = await handleCall(payload.method, payload.params);
    await native("bridge_reply", { id: payload.id, reply });
  });
  await applyBridgeSetting();
}
