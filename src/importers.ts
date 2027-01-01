// Leaflet — reading exports of other bookmark and read-later apps.
//
// JSON: bookmark files of Firefox and Chromium browsers, Toby, and any list of
// objects with a link in it (Omnivore, GoodLinks, Anybox and others).
// ENEX: notes clipped with Evernote.

import type { Node } from "./model";
import { makeBookmark, makeFolder, parseTags } from "./model";
import { isWebUrl } from "./urls";

const first = (o: any, keys: string[]): unknown => {
  for (const k of keys) if (o[k] !== undefined && o[k] !== null && o[k] !== "") return o[k];
  return undefined;
};
const text = (v: unknown): string => (typeof v === "string" ? v.trim() : "");

/** Seconds since epoch from seconds, milli- or microseconds, or a date. */
export function readDate(v: unknown): number | undefined {
  const s = typeof v === "string" ? v.trim() : v;
  if (s === "" || s === null || s === undefined || typeof s === "boolean") return undefined;
  let n = Number(s);
  if (Number.isNaN(n)) n = Date.parse(String(s)) / 1000;
  else if (n > 1e14) n /= 1e6;
  else if (n > 1e11) n /= 1000;
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : undefined;
}

/** Tags from a list of names or objects, from text like `a, b`, or `["a","b"]`. */
export function readTags(v: unknown): string[] {
  if (Array.isArray(v)) return parseTags(v.map((t) => text(typeof t === "object" && t ? first(t, ["name", "label", "title"]) : t).replace(/,/g, " ")).join(","));
  const s = text(v);
  const list = /^\[(.*)\]$/s.exec(s);
  if (list) return parseTags(list[1].replace(/(^|,)\s*["']|["']\s*(?=,|$)/g, "$1"));
  return parseTags(s.includes(",") ? s : s.replace(/[\s|]+/g, ","));
}

function bookmark(url: unknown, title: unknown): Node | null {
  const u = text(url);
  // Browsers also list their own pages and bookmarklets, which can't be kept.
  return /^(https?|ftp|file):/i.test(u) ? makeBookmark(text(title) || u, u) : null;
}

function firefox(raw: any): Node[] {
  if (Array.isArray(raw.children)) {
    const children = raw.children.flatMap(firefox);
    if (!children.length) return [];
    if (!text(raw.title)) return children;
    return [{ ...makeFolder(raw.title), children }];
  }
  const b = bookmark(raw.uri, raw.title);
  if (!b) return [];
  b.addDate = readDate(raw.dateAdded) ?? b.addDate;
  const tags = readTags(raw.tags ? String(raw.tags).split(",") : "");
  if (tags.length) b.tags = tags;
  return [b];
}

/** Chromium counts microseconds from the year 1601. */
const chromiumDate = (v: unknown): number | undefined => {
  const s = Number(v) / 1e6 - 11_644_473_600;
  return s > 0 ? Math.floor(s) : undefined;
};

function chromium(raw: any): Node[] {
  if (raw?.type === "folder") {
    const children = (raw.children ?? []).flatMap(chromium);
    return children.length ? [{ ...makeFolder(text(raw.name) || "Untitled"), children }] : [];
  }
  const b = bookmark(raw?.url, raw?.name);
  if (b) b.addDate = chromiumDate(raw.date_added) ?? b.addDate;
  return b ? [b] : [];
}

function toby(data: any): Node[] {
  return data.lists.flatMap((list: any) => {
    const tags = readTags(list.labels);
    const children = list.cards.flatMap((c: any) => {
      const b = bookmark(c?.url, text(c?.customTitle) || c?.title);
      if (!b) return [];
      if (text(c.customDescription)) b.note = text(c.customDescription);
      if (tags.length) b.tags = [...tags];
      return [b];
    });
    return children.length ? [{ ...makeFolder(text(list.title) || "Untitled"), children }] : [];
  });
}

function anyItem(raw: any): Node[] {
  if (!raw || typeof raw !== "object") return [];
  const b = bookmark(first(raw, ["url", "link", "href", "uri", "originalUrl", "source_url"]), first(raw, ["title", "name"]));
  if (!b) return [];
  const tags = readTags(first(raw, ["tags", "labels", "tag_names"]));
  if (tags.length) b.tags = tags;
  const note = text(first(raw, ["note", "notes", "comment"]));
  if (note) b.note = note;
  const excerpt = text(first(raw, ["excerpt", "description", "summary"]));
  if (excerpt) b.excerpt = excerpt;
  const cover = text(first(raw, ["cover", "thumbnail", "image", "preview_image_url"]));
  if (isWebUrl(cover)) b.cover = cover;
  b.addDate = readDate(first(raw, ["created", "createdAt", "created_at", "addedAt", "dateAdded", "date_added", "savedAt", "saved_at", "added"])) ?? b.addDate;
  if (first(raw, ["favorite", "starred", "isStarred", "important", "is_favorited"]) === true) b.favorite = true;
  return [b];
}

/** Bookmarks in parsed JSON from another app, or an empty list. */
export function parseOtherJson(data: any): Node[] {
  if (!data || typeof data !== "object") return [];
  if (Array.isArray(data)) return data.flatMap(anyItem);
  if (data.roots && typeof data.roots === "object") return Object.values(data.roots).flatMap(chromium);
  if (Array.isArray(data.lists) && data.lists.every((l: any) => Array.isArray(l?.cards))) return toby(data);
  if (String(data.type ?? "").startsWith("text/x-moz-place")) return firefox(data);
  // {"bookmarks": [...]} and the like: take the list with the most links.
  const lists = Object.values(data).filter(Array.isArray).map((l: any) => l.flatMap(anyItem) as Node[]);
  return lists.sort((a, b) => b.length - a.length)[0] ?? [];
}

/** Evernote: every note that was clipped from a web page. */
export function parseEnex(xml: string): Node[] {
  const doc = new DOMParser().parseFromString(xml, "text/xml");
  return [...doc.querySelectorAll("note")].flatMap((note) => {
    const get = (sel: string) => note.querySelector(sel)?.textContent?.trim() ?? "";
    const b = bookmark(get("source-url"), get("title"));
    if (!b) return [];
    const t = /^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)Z$/.exec(get("created"));
    if (t) b.addDate = Date.UTC(+t[1], +t[2] - 1, +t[3], +t[4], +t[5], +t[6]) / 1000;
    const tags = readTags([...note.querySelectorAll("tag")].map((x) => x.textContent ?? ""));
    if (tags.length) b.tags = tags;
    const body = new DOMParser().parseFromString(get("content"), "text/html").body.textContent?.replace(/\s+/g, " ").trim();
    if (body) b.excerpt = body.slice(0, 500);
    return [b];
  });
}
