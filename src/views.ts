// Leaflet — what the main pane shows: smart views, collection contents,
// search filtering and sorting. Pure functions over the library so they are
// easy to test.

import type { Library, Node, TrashEntry } from "./model";
import { allBookmarks, findById, nowSeconds, pathTo } from "./model";
import { matchNode, type Term } from "./search";
import { domainOf, normalizeUrl } from "./urls";

export type SmartView = "all" | "unsorted" | "favorites" | "recent" | "untagged" | "duplicates" | "broken" | "trash";

export type View =
  | { kind: SmartView }
  | { kind: "collection"; id: string }
  | { kind: "tag"; tag: string };

export type SortMode = "manual" | "newest" | "oldest" | "title" | "title-desc" | "domain" | "visited";

export const SORT_LABELS: Record<SortMode, string> = {
  manual: "Manual order",
  newest: "Newest first",
  oldest: "Oldest first",
  title: "Title A → Z",
  "title-desc": "Title Z → A",
  domain: "Site",
  visited: "Recently opened",
};

export const SMART_VIEWS: { kind: SmartView; label: string }[] = [
  { kind: "all", label: "All bookmarks" },
  { kind: "unsorted", label: "Unsorted" },
  { kind: "favorites", label: "Favorites" },
  { kind: "recent", label: "Recently added" },
  { kind: "untagged", label: "Untagged" },
  { kind: "duplicates", label: "Duplicates" },
  { kind: "broken", label: "Broken links" },
  { kind: "trash", label: "Trash" },
];

const RECENT_DAYS = 30;

/** One row in the main pane. */
export interface Item {
  node: Node;
  /** Ancestor folders (root first). */
  path: Node[];
  /** Present for items shown from the trash. */
  trash?: TrashEntry;
}

export interface ViewOptions {
  terms: Term[];
  sort: SortMode;
  /** In a collection, also show bookmarks from sub-collections. */
  includeNested: boolean;
}

/** Map of normalized URL → number of bookmarks with it (only > 1 kept). */
export function duplicateKeys(forest: Node[]): Set<string> {
  const counts = new Map<string, number>();
  for (const { node } of allBookmarks(forest)) {
    const k = normalizeUrl(node.url);
    counts.set(k, (counts.get(k) ?? 0) + 1);
  }
  return new Set([...counts].filter(([, c]) => c > 1).map(([k]) => k));
}

function baseItems(lib: Library, view: View, includeNested: boolean): Item[] {
  const all = () => allBookmarks(lib.forest);
  switch (view.kind) {
    case "all":
      return all();
    case "unsorted":
      return lib.forest.filter((n) => n.type === "bookmark").map((node) => ({ node, path: [] }));
    case "favorites":
      return all().filter((i) => i.node.favorite);
    case "recent": {
      const cutoff = nowSeconds() - RECENT_DAYS * 86400;
      return all().filter((i) => (i.node.addDate ?? 0) >= cutoff);
    }
    case "untagged":
      return all().filter((i) => !i.node.tags?.length);
    case "broken":
      return all().filter((i) => i.node.broken);
    case "duplicates": {
      const keys = duplicateKeys(lib.forest);
      return all().filter((i) => keys.has(normalizeUrl(i.node.url)));
    }
    case "trash":
      return [...lib.trash]
        .sort((a, b) => b.deletedAt - a.deletedAt)
        .map((t) => ({ node: t.node, path: [], trash: t }));
    case "tag":
      return all().filter((i) => i.node.tags?.some((t) => t === view.tag || t.startsWith(view.tag + "/")));
    case "collection": {
      const found = findById(lib.forest, view.id);
      if (!found || found.node.type !== "folder") return [];
      const here = [...(pathTo(lib.forest, view.id) ?? []), found.node];
      if (includeNested) {
        return allBookmarks(found.node.children).map((i) => ({ node: i.node, path: [...here, ...i.path] }));
      }
      return found.node.children.filter((n) => n.type === "bookmark").map((node) => ({ node, path: here }));
    }
  }
}

function compare(sort: SortMode): ((a: Item, b: Item) => number) | null {
  const t = (i: Item) => i.node.title.toLocaleLowerCase();
  switch (sort) {
    case "manual":
      return null;
    case "newest":
      return (a, b) => (b.node.addDate ?? 0) - (a.node.addDate ?? 0);
    case "oldest":
      return (a, b) => (a.node.addDate ?? 0) - (b.node.addDate ?? 0);
    case "title":
      return (a, b) => t(a).localeCompare(t(b));
    case "title-desc":
      return (a, b) => t(b).localeCompare(t(a));
    case "domain":
      return (a, b) => domainOf(a.node.url).localeCompare(domainOf(b.node.url)) || t(a).localeCompare(t(b));
    case "visited":
      return (a, b) => (b.node.lastVisit ?? 0) - (a.node.lastVisit ?? 0);
  }
}

/** Compute the items for a view, filtered by the search terms and sorted. */
export function computeItems(lib: Library, view: View, opts: ViewOptions): Item[] {
  let items = baseItems(lib, view, opts.includeNested);
  if (opts.terms.length) {
    const needsDupes = opts.terms.some((t) => t.field === "is" && (t.value === "duplicate" || t.value === "dupe"));
    const dupes = needsDupes ? duplicateKeys(lib.forest) : undefined;
    items = items.filter((i) =>
      matchNode(i.node, opts.terms, { path: i.path, duplicateKeys: dupes, urlKey: normalizeUrl }),
    );
  }
  if (view.kind === "duplicates") {
    // Keep duplicates grouped together regardless of sort.
    const cmp = compare(opts.sort === "manual" ? "oldest" : opts.sort) ?? (() => 0);
    return items.sort((a, b) => normalizeUrl(a.node.url).localeCompare(normalizeUrl(b.node.url)) || cmp(a, b));
  }
  const cmp = compare(view.kind === "recent" && opts.sort === "manual" ? "newest" : opts.sort);
  return cmp ? [...items].sort(cmp) : items;
}

/** Number of items in each smart view (for sidebar badges). */
export function smartCounts(lib: Library): Record<SmartView, number> {
  const all = allBookmarks(lib.forest);
  const cutoff = nowSeconds() - RECENT_DAYS * 86400;
  const keys = duplicateKeys(lib.forest);
  return {
    all: all.length,
    unsorted: lib.forest.filter((n) => n.type === "bookmark").length,
    favorites: all.filter((i) => i.node.favorite).length,
    recent: all.filter((i) => (i.node.addDate ?? 0) >= cutoff).length,
    untagged: all.filter((i) => !i.node.tags?.length).length,
    duplicates: keys.size ? all.filter((i) => keys.has(normalizeUrl(i.node.url))).length : 0,
    broken: all.filter((i) => i.node.broken).length,
    trash: lib.trash.length,
  };
}

export function viewKey(v: View): string {
  return v.kind === "collection" ? `c:${v.id}` : v.kind === "tag" ? `t:${v.tag}` : v.kind;
}

export function viewTitle(lib: Library, v: View): string {
  if (v.kind === "collection") return findById(lib.forest, v.id)?.node.title ?? "Collection";
  if (v.kind === "tag") return `#${v.tag}`;
  return SMART_VIEWS.find((s) => s.kind === v.kind)?.label ?? "";
}

/** Total bookmark count under a folder (recursive). */
export function deepCount(folder: Node): number {
  let n = 0;
  for (const c of folder.children) n += c.type === "folder" ? deepCount(c) : 1;
  return n;
}
