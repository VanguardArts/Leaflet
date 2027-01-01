// Leaflet — what the main pane shows: smart views, collection contents,
// search filtering and sorting. Pure functions over the library so they are
// easy to test.

import type { Library, Node, SavedSearch, TrashEntry } from "./model";
import { allBookmarks, findById, nowSeconds, pathTo, walk } from "./model";
import { matchNode, parseQuery, type Term } from "./search";
import { domainOf, normalizeUrl } from "./urls";
import { tr } from "./i18n";

export type SmartView = "all" | "unsorted" | "favorites" | "recent" | "reminders" | "highlights" | "untagged" | "duplicates" | "broken" | "trash";

export type View =
  | { kind: SmartView }
  | { kind: "collection"; id: string }
  | { kind: "tag"; tag: string }
  | { kind: "search"; id: string };

export type SortMode = "manual" | "newest" | "oldest" | "title" | "title-desc" | "domain" | "visited";

export const SORT_LABELS: Record<SortMode, string> = {
  manual: tr("Manual order"),
  newest: tr("Newest first"),
  oldest: tr("Oldest first"),
  title: tr("Title A → Z"),
  "title-desc": tr("Title Z → A"),
  domain: tr("Site"),
  visited: tr("Recently opened"),
};

export const SMART_VIEWS: { kind: SmartView; label: string }[] = [
  { kind: "all", label: tr("All bookmarks") },
  { kind: "unsorted", label: tr("Unsorted") },
  { kind: "favorites", label: tr("Favorites") },
  { kind: "recent", label: tr("Recently added") },
  { kind: "highlights", label: tr("Highlights") },
  { kind: "reminders", label: tr("Reminders") },
  { kind: "untagged", label: tr("Untagged") },
  { kind: "duplicates", label: tr("Duplicates") },
  { kind: "broken", label: tr("Broken links") },
  { kind: "trash", label: tr("Trash") },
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
  /** Hits inside saved page copies: term → bookmark ids. */
  contentHits?: Map<string, Set<string>>;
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

export function savedSearch(lib: Library, id: string): SavedSearch | undefined {
  return lib.searches?.find((s) => s.id === id);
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
    case "highlights":
      return all().filter((i) => i.node.highlights?.length);
    case "reminders":
      return all().filter((i) => i.node.remindAt).sort((a, b) => a.node.remindAt! - b.node.remindAt!);
    case "search":
      return computeItems(lib, { kind: "all" }, { terms: parseQuery(savedSearch(lib, view.id)?.query ?? ""), sort: "manual", includeNested });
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

const collator = new Intl.Collator();

function compare(sort: SortMode): ((a: Item, b: Item) => number) | null {
  const byTitle = (a: Item, b: Item) => collator.compare(a.node.title, b.node.title);
  switch (sort) {
    case "manual":
      return null;
    case "newest":
      return (a, b) => (b.node.addDate ?? 0) - (a.node.addDate ?? 0);
    case "oldest":
      return (a, b) => (a.node.addDate ?? 0) - (b.node.addDate ?? 0);
    case "title":
      return byTitle;
    case "title-desc":
      return (a, b) => byTitle(b, a);
    case "domain":
      return (a, b) => domainOf(a.node.url).localeCompare(domainOf(b.node.url)) || byTitle(a, b);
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
      matchNode(i.node, opts.terms, { path: i.path, duplicateKeys: dupes, urlKey: normalizeUrl, contentHits: opts.contentHits }),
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
  const counts: Record<SmartView, number> = {
    all: 0,
    unsorted: 0,
    favorites: 0,
    recent: 0,
    highlights: 0,
    reminders: 0,
    untagged: 0,
    duplicates: 0,
    broken: 0,
    trash: lib.trash.length,
  };
  const cutoff = nowSeconds() - RECENT_DAYS * 86400;
  const perUrl = new Map<string, number>();
  walk(lib.forest, (n, path) => {
    if (n.type !== "bookmark") return;
    counts.all++;
    if (!path.length) counts.unsorted++;
    if (n.favorite) counts.favorites++;
    if ((n.addDate ?? 0) >= cutoff) counts.recent++;
    if (n.highlights?.length) counts.highlights++;
    if (n.remindAt) counts.reminders++;
    if (!n.tags?.length) counts.untagged++;
    if (n.broken) counts.broken++;
    const key = normalizeUrl(n.url);
    perUrl.set(key, (perUrl.get(key) ?? 0) + 1);
  });
  for (const c of perUrl.values()) if (c > 1) counts.duplicates += c;
  return counts;
}

export function viewKey(v: View): string {
  return v.kind === "collection" ? `c:${v.id}` : v.kind === "tag" ? `t:${v.tag}` : v.kind === "search" ? `s:${v.id}` : v.kind;
}

export function viewTitle(lib: Library, v: View): string {
  if (v.kind === "collection") return findById(lib.forest, v.id)?.node.title ?? tr("Collection");
  if (v.kind === "tag") return `#${v.tag}`;
  if (v.kind === "search") return savedSearch(lib, v.id)?.name ?? tr("Saved search");
  return SMART_VIEWS.find((s) => s.kind === v.kind)?.label ?? "";
}

/** Total bookmark count under a folder (recursive). */
export function deepCount(folder: Node): number {
  let n = 0;
  for (const c of folder.children) n += c.type === "folder" ? deepCount(c) : 1;
  return n;
}
