// Leaflet — additional import / export formats.
//
//   Import: Netscape HTML (any browser, Raindrop, Pocket, Pinboard HTML),
//           Leaflet JSON backups, CSV (Raindrop / generic url,title,... CSV),
//           Pinboard JSON, other apps (see importers.ts), and lists of URLs.
//   Export: Netscape HTML, Leaflet JSON (lossless, includes trash),
//           CSV (Raindrop-compatible columns), Markdown, plain links.

import { serializeFeed } from "./feed";
import type { Highlight, Library, Node, SavedSearch } from "./model";
import { allBookmarks, HIGHLIGHT_COLORS, makeBookmark, makeFolder, makeId, nowSeconds, parseTags, walk } from "./model";
import { parseEnex, parseOtherJson, readDate, readTags } from "./importers";
import { parseNetscape, serializeNetscape } from "./parser";
import { serializeSharePage, type ShareOptions } from "./share-page";
import { safeUrl } from "./urls";
import { tr } from "./i18n";

export type ExportFormat = "rss" | "html" | "page" | "json" | "csv" | "md" | "highlights" | "highlights-csv" | "txt";

export const EXPORT_FORMATS: { id: ExportFormat; label: string; ext: string; mime: string }[] = [
  { id: "html", label: tr("Netscape HTML (browsers, Raindrop, …)"), ext: "html", mime: "text/html" },
  { id: "page", label: tr("Web page to share or publish"), ext: "html", mime: "text/html" },
  { id: "rss", label: tr("RSS feed to publish"), ext: "xml", mime: "application/rss+xml" },
  { id: "json", label: tr("Leaflet JSON backup (lossless)"), ext: "json", mime: "application/json" },
  { id: "csv", label: tr("CSV spreadsheet"), ext: "csv", mime: "text/csv" },
  { id: "md", label: tr("Markdown"), ext: "md", mime: "text/markdown" },
  { id: "highlights", label: tr("Highlights and notes (Markdown)"), ext: "md", mime: "text/markdown" },
  { id: "highlights-csv", label: tr("Highlights (CSV spreadsheet)"), ext: "csv", mime: "text/csv" },
  { id: "txt", label: tr("Links only (text)"), ext: "txt", mime: "text/plain" },
];

// ---------------------------------------------------------------------------
// JSON
// ---------------------------------------------------------------------------

const JSON_FORMAT = "leaflet-library";
const JSON_VERSION = 1;

export function serializeJson(lib: Library): string {
  return JSON.stringify({ format: JSON_FORMAT, version: JSON_VERSION, exportedAt: new Date().toISOString(), ...lib }, null, 2);
}

function reviveHighlights(raw: unknown): Highlight[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((x) => x && typeof x.text === "string" && x.text)
    .map((x) => ({
      id: typeof x.id === "string" && x.id ? x.id : makeId(),
      text: x.text,
      color: HIGHLIGHT_COLORS.includes(x.color) ? x.color : "yellow",
      created: Number(x.created) || nowSeconds(),
      ...(typeof x.note === "string" && x.note ? { note: x.note } : {}),
      ...(Number.isInteger(x.page) && x.page > 0 ? { page: x.page } : {}),
    }));
}

/** Validate one node read from a file or another device. */
export function reviveNode(raw: any): Node | null {
  if (!raw || typeof raw !== "object") return null;
  const isF = raw.type === "folder" || Array.isArray(raw.children) && raw.children.length > 0 && !raw.url;
  const node: Node = isF ? makeFolder(String(raw.title ?? "Untitled")) : makeBookmark(String(raw.title ?? raw.url ?? ""), String(raw.url ?? ""));
  if (typeof raw.id === "string" && raw.id) node.id = raw.id;
  for (const k of ["addDate", "lastModified", "lastVisit", "checkedAt", "remindAt", "archivedAt"] as const) {
    if (typeof raw[k] === "number") node[k] = raw[k];
  }
  for (const k of ["icon", "note", "excerpt", "cover", "color", "emoji", "file"] as const) {
    if (typeof raw[k] === "string" && raw[k]) node[k] = raw[k];
  }
  if (Array.isArray(raw.tags)) node.tags = raw.tags.map(String);
  const highlights = reviveHighlights(raw.highlights);
  if (highlights.length) node.highlights = highlights;
  if (raw.favorite) node.favorite = true;
  if (raw.broken) node.broken = true;
  if (isF && Array.isArray(raw.children)) {
    node.children = raw.children.map(reviveNode).filter((n: Node | null): n is Node => !!n);
  }
  return node;
}

export function parseJson(text: string): Library | null {
  let data: any;
  try {
    data = JSON.parse(text);
  } catch {
    return null;
  }
  // Leaflet backup
  if (data && Array.isArray(data.forest)) {
    const searches: SavedSearch[] = (Array.isArray(data.searches) ? data.searches : [])
      .filter((s: any) => s && typeof s.name === "string" && typeof s.query === "string")
      .map((s: any) => ({ id: String(s.id || makeId()), name: s.name, query: s.query }));
    return {
      ...(searches.length ? { searches } : {}),
      forest: data.forest.map(reviveNode).filter(Boolean),
      trash: Array.isArray(data.trash)
        ? data.trash
            .map((t: any) => ({ node: reviveNode(t.node), parentId: t.parentId ?? null, deletedAt: Number(t.deletedAt) || 0 }))
            .filter((t: any) => t.node)
        : [],
    };
  }
  // Pinboard JSON: [{href, description, extended, tags: "a b", time, toread}]
  if (Array.isArray(data) && data.every((d) => d && typeof d.href === "string")) {
    return {
      forest: data.map((d: any) => {
        const b = makeBookmark(d.description || d.href, d.href);
        if (d.extended) b.note = String(d.extended);
        if (d.tags) b.tags = parseTags(String(d.tags).replace(/\s+/g, ","));
        const t = Date.parse(d.time);
        if (!Number.isNaN(t)) b.addDate = Math.floor(t / 1000);
        return b;
      }),
      trash: [],
    };
  }
  return null;
}

// ---------------------------------------------------------------------------
// CSV (RFC 4180)
// ---------------------------------------------------------------------------

function csvCell(value: string): string {
  return /[",\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}

const iso = (s?: number) => (s ? new Date(s * 1000).toISOString() : "");

/** Raindrop-compatible columns, so the file round-trips through Raindrop too. */
export function serializeCsv(forest: Node[]): string {
  const rows = [["id", "title", "note", "excerpt", "url", "folder", "tags", "created", "cover", "highlights", "favorite"]];
  for (const { node, path } of allBookmarks(forest)) {
    rows.push([
      node.id,
      node.title,
      node.note ?? "",
      node.excerpt ?? "",
      node.url,
      path.map((p) => p.title).join("/"),
      (node.tags ?? []).join(", "),
      iso(node.addDate),
      node.cover ?? "",
      (node.highlights ?? []).map((x) => `Highlight:${x.text}${x.note ? `\nNote:${x.note}` : ""}`).join("\n"),
      node.favorite ? "true" : "false",
    ]);
  }
  return rows.map((r) => r.map(csvCell).join(",")).join("\r\n") + "\r\n";
}

export function parseCsvRows(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i++;
        } else quoted = false;
      } else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") {
      row.push(cell);
      cell = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(cell);
      cell = "";
      if (row.some((x) => x !== "")) rows.push(row);
      row = [];
    } else cell += c;
  }
  if (cell !== "" || row.length) {
    row.push(cell);
    if (row.some((x) => x !== "")) rows.push(row);
  }
  return rows;
}

/** Import a CSV with a header row. Recognizes common column names. */
export function parseCsv(text: string): Node[] | null {
  const rows = parseCsvRows(text.replace(/^﻿/, ""));
  if (rows.length < 2) return null;
  const header = rows[0].map((h) => h.trim().toLowerCase());
  const col = (...names: string[]) => names.map((n) => header.indexOf(n)).find((i) => i >= 0) ?? -1;
  const iUrl = col("url", "link", "href", "address");
  if (iUrl < 0) return null;
  const iTitle = col("title", "name", "description");
  const iNote = col("note", "notes", "extended", "comment", "comments");
  // Instapaper calls it "selection", Diigo "description".
  const described = col("excerpt", "summary", "selection", "description");
  const iExcerpt = described === iTitle ? -1 : described;
  const iFolder = col("folder", "collection", "path", "category");
  const iTags = col("tags", "document tags", "labels", "keywords");
  const iCreated = col("created", "added", "date", "time_added", "add_date", "time", "timestamp", "saved date", "created_at", "saved_at", "date added");
  const iCover = col("cover", "image");
  const iHighlights = col("highlights");
  const iFav = col("favorite", "important", "starred");

  const forest: Node[] = [];
  const folders = new Map<string, Node>();
  const folderFor = (path: string): Node[] => {
    const parts = path.split("/").map((p) => p.trim()).filter(Boolean);
    let arr = forest;
    let key = "";
    for (const p of parts) {
      key += "/" + p;
      let f = folders.get(key);
      if (!f) {
        f = makeFolder(p);
        folders.set(key, f);
        arr.push(f);
      }
      arr = f.children;
    }
    return arr;
  };

  for (const r of rows.slice(1)) {
    const url = (r[iUrl] ?? "").trim();
    if (!url) continue;
    const b = makeBookmark((iTitle >= 0 && r[iTitle]?.trim()) || url, url);
    if (iNote >= 0 && r[iNote]) b.note = r[iNote];
    if (iExcerpt >= 0 && r[iExcerpt]) b.excerpt = r[iExcerpt];
    if (iTags >= 0 && r[iTags]) {
      const tags = readTags(r[iTags]);
      if (tags.length) b.tags = tags;
    }
    if (iCreated >= 0) b.addDate = readDate(r[iCreated]) ?? b.addDate;
    if (iCover >= 0 && r[iCover]) b.cover = r[iCover];
    if (iHighlights >= 0 && r[iHighlights]) {
      const found = r[iHighlights]
        .split(/^Highlight:/m)
        .map((part) => part.trim())
        .filter(Boolean)
        .map((part) => {
          const [text, note] = part.split(/\n\s*Note:/);
          return { text: text.trim(), note: note?.trim() };
        });
      const highlights = reviveHighlights(found);
      if (highlights.length) b.highlights = highlights;
    }
    if (iFav >= 0 && /^(true|1|yes)$/i.test(r[iFav] ?? "")) b.favorite = true;
    folderFor(iFolder >= 0 ? r[iFolder] ?? "" : "").push(b);
  }
  return forest;
}

// ---------------------------------------------------------------------------
// Markdown
// ---------------------------------------------------------------------------

export function serializeMarkdown(forest: Node[]): string {
  const out: string[] = ["# Bookmarks", ""];
  const mdEsc = (s: string) => s.replace(/([\[\]])/g, "\\$1");
  const emit = (nodes: Node[], depth: number) => {
    const loose = nodes.filter((n) => n.type === "bookmark");
    for (const b of loose) {
      const tags = b.tags?.length ? " " + b.tags.map((t) => `#${t.replace(/\s+/g, "-")}`).join(" ") : "";
      const star = b.favorite ? " ★" : "";
      out.push(`- [${mdEsc(b.title)}](${b.url.replace(/\)/g, "%29")})${star}${tags}`);
      if (b.note) out.push(`  > ${b.note.replace(/\n/g, "\n  > ")}`);
      for (const x of b.highlights ?? []) out.push(`  - “${mdEsc(x.text)}”${x.note ? ` (${mdEsc(x.note)})` : ""}`);
    }
    if (loose.length) out.push("");
    for (const f of nodes.filter((n) => n.type === "folder")) {
      out.push(`${"#".repeat(Math.min(depth + 2, 6))} ${f.title}`, "");
      emit(f.children, depth + 1);
    }
  };
  emit(forest, 0);
  return out.join("\n").replace(/\n{3,}/g, "\n\n");
}

/** Only what was highlighted or written down, page by page. */
export function serializeHighlights(forest: Node[]): string {
  const out = ["# Highlights", ""];
  for (const { node } of allBookmarks(forest)) {
    if (!node.highlights?.length) continue;
    out.push(`## [${node.title.replace(/([\[\]])/g, "\\$1")}](${node.url.replace(/\)/g, "%29")})`, "");
    if (node.note) out.push(node.note, "");
    for (const x of node.highlights) out.push(`> ${x.text.replace(/\n/g, "\n> ")}`, "", ...(x.note ? [x.note, ""] : []));
  }
  return out.join("\n");
}

/** One row for each highlight. */
export function serializeHighlightsCsv(forest: Node[]): string {
  const rows = [["title", "url", "highlight", "note", "color", "page", "created"]];
  for (const { node } of allBookmarks(forest)) {
    for (const x of node.highlights ?? []) rows.push([node.title, node.url, x.text, x.note ?? "", x.color, x.page ? String(x.page) : "", new Date(x.created * 1000).toISOString()]);
  }
  return rows.map((r) => r.map(csvCell).join(",")).join("\r\n") + "\r\n";
}

/** Stored files with the place each should get in an archive: collections become folders. */
export function filesIn(nodes: Node[]): { file: string; name: string }[] {
  const clean = (s: string) => s.replace(/[<>:"/\\|?*\u0000-\u001f]+/g, " ").replace(/\s+/g, " ").replace(/^[. ]+|[. ]+$/g, "").slice(0, 80) || "_";
  const taken = new Set<string>();
  const out: { file: string; name: string }[] = [];
  walk(nodes, (n, path) => {
    if (!n.file) return;
    const [, stem, ext] = /^(.*?)(\.[a-z0-9]{1,8})?$/is.exec(n.file)!;
    const base = [...path.map((p) => clean(p.title)), clean(stem)].join("/");
    let name = base + (ext ?? "");
    for (let i = 2; taken.has(name.toLowerCase()); i++) name = `${base} (${i})${ext ?? ""}`;
    taken.add(name.toLowerCase());
    out.push({ file: n.file, name });
  });
  return out;
}

// ---------------------------------------------------------------------------
// Plain text
// ---------------------------------------------------------------------------

/** Pull every http(s) URL out of arbitrary text (one bookmark each). */
export function parseUrlList(text: string): Node[] {
  const seen = new Set<string>();
  const out: Node[] = [];
  for (const m of text.matchAll(/https?:\/\/[^\s<>"'`)\]]+/gi)) {
    const url = m[0].replace(/[.,;:!?]+$/, "");
    if (seen.has(url) || !safeUrl(url)) continue;
    seen.add(url);
    out.push(makeBookmark(url, url));
  }
  return out;
}

// ---------------------------------------------------------------------------
// Dispatch
// ---------------------------------------------------------------------------

export interface ImportResult {
  forest: Node[];
  trash?: Library["trash"];
  format: string;
}

/** Sniff the format of `text` and parse it. Returns null if nothing found. */
export function importAny(text: string, filename = ""): ImportResult | null {
  const trimmed = text.trimStart();
  const name = filename.toLowerCase();
  if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
    const lib = parseJson(trimmed);
    if (lib) return { forest: lib.forest, trash: lib.trash, format: "JSON" };
    try {
      const forest = parseOtherJson(JSON.parse(trimmed));
      if (forest.length) return { forest, format: "JSON" };
    } catch {
      /* not JSON after all */
    }
  }
  if (name.endsWith(".enex") || /<en-export/i.test(trimmed.slice(0, 2000))) {
    const forest = parseEnex(trimmed);
    return forest.length ? { forest, format: "Evernote" } : null;
  }
  if (/<dl|<dt|netscape-bookmark/i.test(trimmed.slice(0, 5000)) || name.endsWith(".html") || name.endsWith(".htm")) {
    const forest = parseNetscape(text);
    if (forest.length) return { forest, format: "HTML" };
  }
  if (name.endsWith(".csv") || /^[^\n]*\burl\b[^\n]*,/i.test(trimmed)) {
    const forest = parseCsv(text);
    if (forest && forest.length) return { forest, format: "CSV" };
  }
  const urls = parseUrlList(text);
  if (urls.length) return { forest: urls, format: "URL list" };
  return null;
}

export function exportAs(format: ExportFormat, lib: Library, page: ShareOptions = { title: "Bookmarks" }): string {
  switch (format) {
    case "page":
      return serializeSharePage(lib.forest, page);
    case "rss":
      return serializeFeed(lib.forest, page);
    case "html":
      return serializeNetscape(lib.forest);
    case "json":
      return serializeJson(lib);
    case "csv":
      return serializeCsv(lib.forest);
    case "md":
      return serializeMarkdown(lib.forest);
    case "highlights":
      return serializeHighlights(lib.forest);
    case "highlights-csv":
      return serializeHighlightsCsv(lib.forest);
    case "txt":
      return allBookmarks(lib.forest).map((i) => `${i.node.url}\n`).join("");
  }
}

/** Give every node in `forest` a fresh id (avoid collisions when merging). */
export function reassignIds(forest: Node[], makeId: () => string): void {
  walk(forest, (n) => {
    n.id = makeId();
  });
}
