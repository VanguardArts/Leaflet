// Leaflet — core data model and pure tree helpers.
// A bookmark collection is a forest of folders ("collections") and bookmarks
// (the root is an array of nodes). Bookmarks have a URL; folders have
// children. Both share a stable string id so the UI can reference nodes
// independently of their position in the tree.

export type NodeType = "bookmark" | "folder";

/** Content type, detected from the URL (Raindrop-style filters). */
export type ContentKind = "link" | "article" | "video" | "image" | "document" | "audio";

export type HighlightColor = "yellow" | "green" | "blue" | "pink" | "purple";
export const HIGHLIGHT_COLORS: HighlightColor[] = ["yellow", "green", "blue", "pink", "purple"];

/** A passage saved from a page. */
export interface Highlight {
  id: string;
  text: string;
  color: HighlightColor;
  note?: string;
  /** In a PDF its page, in a book its chapter, from 1. */
  page?: number;
  /** Seconds since epoch. */
  created: number;
}

/** A search kept in the sidebar. */
export interface SavedSearch {
  id: string;
  name: string;
  query: string;
}

export interface Node {
  id: string;
  type: NodeType;
  title: string;
  /** Bookmark URL. Empty string for folders. */
  url: string;
  /** Netscape ADD_DATE, in seconds since epoch. Optional. */
  addDate?: number;
  /** LAST_MODIFIED, seconds since epoch. Optional. */
  lastModified?: number;
  /** LAST_VISIT, seconds since epoch — set when opened from Leaflet. */
  lastVisit?: number;
  /** Favicon: a data URI or an http(s) URL. */
  icon?: string;
  /** Lowercase-insensitive, de-duplicated list of tags. Bookmarks only. */
  tags?: string[];
  /** Free-form user note / description (Netscape <DD>). */
  note?: string;
  /** Page description fetched from the site's metadata. */
  excerpt?: string;
  /** Cover / preview image URL (og:image). */
  cover?: string;
  /** Starred / "important". */
  favorite?: boolean;
  /** Result of the last link check: true when the link appeared dead. */
  broken?: boolean;
  /** When the link was last checked, seconds since epoch. */
  checkedAt?: number;
  /** Folder accent color (hex) — collections only. */
  color?: string;
  /** Emoji shown instead of the folder icon — collections only. */
  emoji?: string;
  /** Passages saved from the page. */
  highlights?: Highlight[];
  /** When to remind the user, seconds since epoch. */
  remindAt?: number;
  /** When a readable copy of the page was last saved, seconds since epoch. */
  archivedAt?: number;
  /** Name of the stored file, for uploaded files (see files.ts). */
  file?: string;
  /** Children. Empty array for bookmarks. */
  children: Node[];
}

/** A deleted node waiting in the trash, with enough info to restore it. */
export interface TrashEntry {
  node: Node;
  /** Folder it lived in (null = root). */
  parentId: string | null;
  /** Seconds since epoch. */
  deletedAt: number;
}

/** Everything Leaflet persists. */
export interface Library {
  forest: Node[];
  trash: TrashEntry[];
  searches?: SavedSearch[];
}

let idCounter = 0;

/** Generate a reasonably-unique node id that survives within a session. */
export function makeId(): string {
  idCounter += 1;
  const rand = Math.random().toString(36).slice(2, 8);
  const t = Date.now().toString(36);
  return `n_${t}_${idCounter.toString(36)}_${rand}`;
}

export const nowSeconds = (): number => Math.floor(Date.now() / 1000);

export function makeFolder(title: string): Node {
  return { id: makeId(), type: "folder", title, url: "", addDate: nowSeconds(), children: [] };
}

export function makeBookmark(title: string, url: string): Node {
  return { id: makeId(), type: "bookmark", title, url, addDate: nowSeconds(), children: [] };
}

export function isFolder(node: Node): boolean {
  return node.type === "folder";
}

function cloneNode(n: Node): Node {
  const copy: Node = { ...n, children: cloneForest(n.children) };
  if (n.tags) copy.tags = [...n.tags];
  if (n.highlights) copy.highlights = n.highlights.map((h) => ({ ...h }));
  return copy;
}

/** Deep clone a forest (used by the undo history). */
export function cloneForest(nodes: Node[]): Node[] {
  return nodes.map(cloneNode);
}

export function cloneLibrary(lib: Library): Library {
  return {
    forest: cloneForest(lib.forest),
    trash: lib.trash.map((t) => ({ ...t, node: cloneNode(t.node) })),
    ...(lib.searches?.length ? { searches: lib.searches.map((s) => ({ ...s })) } : {}),
  };
}

const sameList = (a: unknown[] | undefined, b: unknown[] | undefined): boolean =>
  a === b || (!!a && !!b && a.length === b.length && a.every((x, i) => x === b[i]));

/** True when two nodes have the same own fields (children compared by identity). */
export function sameNode(a: Node, b: Node): boolean {
  if (!sameList(a.children, b.children) || !sameList(a.tags, b.tags)) return false;
  if (a.highlights !== b.highlights && JSON.stringify(a.highlights) !== JSON.stringify(b.highlights)) return false;
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]) as Set<keyof Node>;
  for (const k of keys) {
    if (k !== "children" && k !== "tags" && k !== "highlights" && a[k] !== b[k]) return false;
  }
  return true;
}

/**
 * Like cloneLibrary, but reuses the nodes of `prev` that have not changed.
 * Keeps a long undo history of a large library small. The result shares
 * structure, so it must never be mutated: clone it before making it live.
 */
export function snapshotLibrary(lib: Library, prev?: Library): Library {
  if (!prev) return cloneLibrary(lib);
  const old = new Map<string, Node>();
  const collect = (n: Node) => {
    old.set(n.id, n);
    n.children.forEach(collect);
  };
  prev.forest.forEach(collect);
  prev.trash.forEach((t) => collect(t.node));
  const snap = (n: Node): Node => {
    const copy: Node = { ...n, children: n.children.map(snap) };
    const before = old.get(n.id);
    if (before && sameNode(before, copy)) return before;
    if (n.tags) copy.tags = [...n.tags];
    if (n.highlights) copy.highlights = n.highlights.map((h) => ({ ...h }));
    return copy;
  };
  return {
    forest: lib.forest.map(snap),
    trash: lib.trash.map((t) => ({ ...t, node: snap(t.node) })),
    ...(lib.searches?.length ? { searches: lib.searches.map((s) => ({ ...s })) } : {}),
  };
}

/** Count nodes recursively. */
export function countNodes(nodes: Node[]): { folders: number; bookmarks: number } {
  let folders = 0;
  let bookmarks = 0;
  for (const n of nodes) {
    if (n.type === "folder") {
      folders += 1;
      const inner = countNodes(n.children);
      folders += inner.folders;
      bookmarks += inner.bookmarks;
    } else {
      bookmarks += 1;
    }
  }
  return { folders, bookmarks };
}

export interface FindResult {
  node: Node;
  /** The array that directly contains `node`. */
  parent: Node[];
  /** Index of `node` within `parent`. */
  index: number;
  /** The folder that contains `node` (null if it is in the root). */
  parentNode: Node | null;
}

/** Find a node by id, returning its node, parent array, and index. */
export function findById(nodes: Node[], id: string, parentNode: Node | null = null): FindResult | null {
  for (let i = 0; i < nodes.length; i++) {
    const node = nodes[i];
    if (node.id === id) {
      return { node, parent: nodes, index: i, parentNode };
    }
    if (node.type === "folder") {
      const found = findById(node.children, id, node);
      if (found) return found;
    }
  }
  return null;
}

/** Remove a node by id and return it (or null). Mutates the forest in place. */
export function removeNode(nodes: Node[], id: string): Node | null {
  for (let i = 0; i < nodes.length; i++) {
    const node = nodes[i];
    if (node.id === id) {
      return nodes.splice(i, 1)[0];
    }
    if (node.type === "folder") {
      const removed = removeNode(node.children, id);
      if (removed) return removed;
    }
  }
  return null;
}

/** True if `ancestor` is a (possibly indirect) parent of `maybeDescendant`. */
export function containsNode(ancestor: Node, maybeDescendantId: string): boolean {
  for (const child of ancestor.children) {
    if (child.id === maybeDescendantId) return true;
    if (child.type === "folder" && containsNode(child, maybeDescendantId)) return true;
  }
  return false;
}

/** Visit every node depth-first. `path` is the chain of ancestor folders. */
export function walk(nodes: Node[], visit: (node: Node, path: Node[]) => void, path: Node[] = []): void {
  for (const n of nodes) {
    visit(n, path);
    if (n.type === "folder" && n.children.length) walk(n.children, visit, [...path, n]);
  }
}

/** All bookmarks beneath `nodes`, with their containing folder path. */
export function allBookmarks(nodes: Node[]): { node: Node; path: Node[] }[] {
  const out: { node: Node; path: Node[] }[] = [];
  walk(nodes, (node, path) => {
    if (node.type === "bookmark") out.push({ node, path });
  });
  return out;
}

/** Ancestor folder chain of a node id (root first), or null if not found. */
export function pathTo(nodes: Node[], id: string): Node[] | null {
  for (const n of nodes) {
    if (n.id === id) return [];
    if (n.type === "folder") {
      const sub = pathTo(n.children, id);
      if (sub) return [n, ...sub];
    }
  }
  return null;
}

/** Normalize a tag: trimmed, internal whitespace collapsed, no leading '#'. */
export function normalizeTag(tag: string): string {
  return tag.trim().replace(/^#+/, "").replace(/\s+/g, " ").toLowerCase();
}

/** Parse a comma-separated tag string into a clean, de-duplicated list. */
export function parseTags(input: string): string[] {
  const out: string[] = [];
  for (const raw of input.split(",")) {
    const t = normalizeTag(raw);
    if (t && !out.includes(t)) out.push(t);
  }
  return out;
}

/** Tag → number of bookmarks carrying it, sorted by name. */
export function tagCounts(nodes: Node[]): Map<string, number> {
  const counts = new Map<string, number>();
  walk(nodes, (n) => {
    for (const t of n.tags ?? []) counts.set(t, (counts.get(t) ?? 0) + 1);
  });
  return new Map([...counts.entries()].sort((a, b) => a[0].localeCompare(b[0])));
}

/** Like tagCounts, with parent tags included: "dev" also counts "dev/rust". */
export function tagTotals(nodes: Node[]): Map<string, number> {
  const counts = new Map<string, number>();
  walk(nodes, (n) => {
    if (!n.tags?.length) return;
    const all = new Set<string>();
    for (const t of n.tags) {
      all.add(t);
      for (let i = t.indexOf("/"); i > 0; i = t.indexOf("/", i + 1)) all.add(t.slice(0, i));
    }
    for (const t of all) counts.set(t, (counts.get(t) ?? 0) + 1);
  });
  return counts;
}

export interface TagRow {
  tag: string;
  /** Bookmarks with this tag or one below it. */
  count: number;
  depth: number;
  /** Has sub-tags. */
  parent: boolean;
}

/** Tags as an indented tree: "dev/rust" goes under "dev". Takes tagTotals. */
export function tagTree(totals: Map<string, number>, collapsed: Set<string> = new Set()): TagRow[] {
  const key = (t: string) => t.split("/");
  const names = [...totals.keys()].sort((a, b) => {
    const [x, y] = [key(a), key(b)];
    for (let i = 0; i < Math.min(x.length, y.length); i++) if (x[i] !== y[i]) return x[i].localeCompare(y[i]) || (x[i] < y[i] ? -1 : 1);
    return x.length - y.length;
  });
  return names
    .map((tag, i) => ({ tag, count: totals.get(tag)!, depth: key(tag).length - 1, parent: !!names[i + 1]?.startsWith(tag + "/") }))
    .filter((r) => ![...collapsed].some((c) => r.tag.startsWith(c + "/")));
}
