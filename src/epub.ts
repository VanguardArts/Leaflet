// Leaflet — reading EPUB books: their chapters, contents and images.

import { strFromU8, unzipSync } from "fflate";
import { sanitize } from "./page-copy";
import { tr } from "./i18n";

const MAX_ENTRY = 50 * 1024 * 1024;
/** Links between chapters become this address plus the chapter's number. */
export const CHAPTER_LINK = "https://chapter.invalid/";

export interface Chapter {
  title: string;
  /** Clean markup, with the images inside. Made when asked for. */
  html: () => string;
}

/** Parse XHTML strictly when it allows that: as HTML, "<title/>" would swallow the page. */
export function parseMarkup(source: string): Document {
  const strict = new DOMParser().parseFromString(source, "application/xhtml+xml");
  const body = strict.querySelector("parsererror") ? null : strict.querySelector("body");
  if (body?.namespaceURI !== "http://www.w3.org/1999/xhtml") return new DOMParser().parseFromString(source, "text/html");
  const doc = document.implementation.createHTMLDocument(strict.querySelector("title")?.textContent ?? "");
  doc.body.replaceWith(doc.importNode(body, true));
  return doc;
}

const TYPES: Record<string, string> = { jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", gif: "image/gif", webp: "image/webp", svg: "image/svg+xml", avif: "image/avif" };

/** A path inside the book, seen from the file `from`. */
export function resolvePath(from: string, href: string): string {
  const path = href.split("#")[0];
  let clean = path;
  try {
    clean = decodeURIComponent(path);
  } catch {
    // keep it as written
  }
  const parts = clean.startsWith("/") ? [] : from.split("/").slice(0, -1);
  for (const p of clean.split("/")) {
    if (p === "..") parts.pop();
    else if (p && p !== ".") parts.push(p);
  }
  return parts.join("/");
}

const xml = (s: string) => new DOMParser().parseFromString(s, "application/xml");
/** Elements by name, whatever prefix the file gives them. */
const all = (root: Document | Element, name: string): Element[] => [...root.getElementsByTagNameNS("*", name)];

function toBase64(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

export function openEpub(bytes: Uint8Array): Chapter[] {
  const files = unzipSync(bytes, { filter: (f) => f.originalSize < MAX_ENTRY && !/\.(ttf|otf|woff2?|mp3|mp4|m4a)$/i.test(f.name) });
  const text = (name: string): string => (files[name] ? strFromU8(files[name]) : "");
  const root = all(xml(text("META-INF/container.xml")), "rootfile")[0]?.getAttribute("full-path");
  if (!root || !files[root]) throw new Error(tr("this is not a complete EPUB file"));
  const opf = xml(text(root));
  const items = all(opf, "item").map((i) => ({ id: i.getAttribute("id"), path: resolvePath(root, i.getAttribute("href") ?? ""), type: i.getAttribute("media-type") ?? "", properties: i.getAttribute("properties") ?? "" }));
  const spine = all(opf, "itemref")
    .map((r) => items.find((i) => i.id === r.getAttribute("idref"))?.path ?? "")
    .filter((p) => files[p]);
  if (!spine.length) throw new Error(tr("the book has no chapters"));
  const locked = new Set(all(xml(text("META-INF/encryption.xml") || "<x/>"), "CipherReference").map((r) => resolvePath("", r.getAttribute("URI") ?? "")));
  if (spine.some((p) => locked.has(p))) throw new Error(tr("the book is copy-protected"));

  const titles = new Map<string, string>();
  const name = (path: string, label: string | null | undefined) => {
    const clean = label?.replace(/\s+/g, " ").trim();
    if (clean && !titles.has(path)) titles.set(path, clean);
  };
  const nav = items.find((i) => /\bnav\b/.test(i.properties))?.path;
  const ncx = items.find((i) => i.type === "application/x-dtbncx+xml")?.path;
  if (nav) parseMarkup(text(nav)).querySelectorAll("nav a[href]").forEach((a) => name(resolvePath(nav, a.getAttribute("href")!), a.textContent));
  if (ncx) for (const p of all(xml(text(ncx)), "navPoint")) name(resolvePath(ncx, all(p, "content")[0]?.getAttribute("src") ?? ""), all(p, "text")[0]?.textContent);

  const chapterHtml = (path: string): string => {
    const doc = parseMarkup(text(path));
    // Covers are often an SVG around one picture; only the picture is kept.
    for (const image of doc.querySelectorAll("image")) {
      const img = doc.createElement("img");
      img.setAttribute("src", image.getAttribute("xlink:href") ?? image.getAttribute("href") ?? "");
      (image.closest("svg") ?? image).replaceWith(img);
    }
    for (const img of doc.querySelectorAll("img")) {
      const src = resolvePath(path, img.getAttribute("src") ?? "");
      const type = TYPES[src.split(".").pop()!.toLowerCase()];
      // Books must not load anything from the network.
      if (files[src] && type) img.setAttribute("src", `data:${type};base64,${toBase64(files[src])}`);
      else img.remove();
    }
    for (const a of doc.querySelectorAll("a[href]")) {
      const href = a.getAttribute("href")!;
      if (/^[a-z][a-z0-9+.-]*:/i.test(href)) continue;
      const at = href.startsWith("#") ? -1 : spine.indexOf(resolvePath(path, href));
      if (at < 0) a.removeAttribute("href");
      else a.setAttribute("href", CHAPTER_LINK + (at + 1));
    }
    return sanitize(doc.body.innerHTML);
  };
  let last = "";
  let part = 1;
  return spine.map((path, i) => {
    // Files the contents do not name continue the chapter before them.
    const own = titles.get(path);
    part = own ? 1 : part + 1;
    last = own ?? last;
    return { title: own ?? (last ? `${last} (${part})` : tr("Section {0}", i + 1)), html: () => chapterHtml(path) };
  });
}
