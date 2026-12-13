// Leaflet — Netscape Bookmark HTML parser and serializer.
//
// The reference dialect (as produced by Firefox, Chrome, Raindrop, Pinboard
// and friends) looks like this on disk:
//
//   <!DOCTYPE NETSCAPE-Bookmark-file-1>
//   <TITLE>Bookmarks</TITLE>
//   <H1>Bookmarks Menu</H1>
//   <DL><p>
//       <DT><H3 ADD_DATE="123" LAST_MODIFIED="123">Folder</H3>
//       <DL><p>
//           <DT><A HREF="https://..." ADD_DATE="123" TAGS="a,b">Title</A>
//           <DD>An optional description / note
//       </DL><p>
//   </DL><p>
//
// Important: although the markup *looks* like the nested `<DL>` is a sibling
// of the `<DT>`, an HTML parser actually nests the `<DL>` inside the `<DT>`
// (because `<DT>` is implicitly closed only when the following `<DL>` begins).
// Likewise a `<DD>` following a bookmark's `<DT>` ends up as the next sibling
// of that `<DT>` inside the parent `<DL>`.
//
// Extended attributes understood (and written) by Leaflet, chosen to be
// compatible with Raindrop.io / Pinboard / Firefox exports:
//   TAGS="a,b"            comma-separated tags
//   LAST_VISIT / LAST_MODIFIED
//   ICON / ICON_URI       favicon (data URI or URL)
//   DATA-COVER            cover image URL               (Raindrop)
//   DATA-IMPORTANT="true" favorite                      (Raindrop)
//   DATA-EXCERPT          fetched page description      (Leaflet)
//   DATA-BROKEN="true"    last link check failed        (Leaflet)
//   DATA-COLOR            collection color              (Leaflet)
//   <DD>                  note / description

import type { Node } from "./model";
import { makeBookmark, makeFolder, parseTags } from "./model";

// ---------------------------------------------------------------------------
// Parsing
// ---------------------------------------------------------------------------

function parseSeconds(value: string | null): number | undefined {
  if (!value) return undefined;
  let n = Number.parseInt(value, 10);
  if (!Number.isFinite(n) || n <= 0) return undefined;
  // Some exporters (e.g. Chrome internals, Pinboard JSON-converted) use ms/µs.
  while (n > 1e11) n = Math.floor(n / 1000);
  return n;
}

/** Return the first element child of `el` with the given tag name (or null). */
function directChild(el: Element, tag: string): Element | null {
  for (const child of Array.from(el.children)) {
    if (child.tagName === tag) return child;
  }
  return null;
}

/** Text of a <DD>, excluding any nested list an odd exporter put inside it. */
function ddText(dd: Element): string {
  let text = "";
  for (const child of Array.from(dd.childNodes)) {
    if (child.nodeType === 3) text += child.textContent ?? "";
    else if (child instanceof Element && child.tagName !== "DL" && child.tagName !== "DT") {
      text += child.textContent ?? "";
    }
  }
  return text.trim();
}

function parseDL(dl: Element): Node[] {
  const nodes: Node[] = [];
  let last: Node | null = null;
  for (const dt of Array.from(dl.children)) {
    if (dt.tagName === "DD") {
      const text = ddText(dt);
      if (last && text) last.note = text;
      // A folder description DD may wrap the folder's DL in sloppy exports.
      const nested = directChild(dt, "DL");
      if (last && last.type === "folder" && nested && last.children.length === 0) {
        last.children = parseDL(nested);
      }
      continue;
    }
    if (dt.tagName !== "DT") continue;

    const h3 = directChild(dt, "H3");
    const a = directChild(dt, "A");

    if (h3) {
      const folder = makeFolder((h3.textContent ?? "").trim() || "Untitled");
      folder.addDate = parseSeconds(h3.getAttribute("ADD_DATE"));
      folder.lastModified = parseSeconds(h3.getAttribute("LAST_MODIFIED"));
      const color = h3.getAttribute("DATA-COLOR");
      if (color) folder.color = color;
      const subDl = directChild(dt, "DL");
      folder.children = subDl ? parseDL(subDl) : [];
      // A DD for a folder sometimes lands inside the DT.
      const dd = directChild(dt, "DD");
      if (dd) {
        const text = ddText(dd);
        if (text) folder.note = text;
        const ddl = directChild(dd, "DL");
        if (ddl && folder.children.length === 0) folder.children = parseDL(ddl);
      }
      nodes.push(folder);
      last = folder;
    } else if (a) {
      const href = a.getAttribute("HREF") ?? "";
      const titleAttr = a.getAttribute("title");
      const text = (a.textContent ?? "").trim();
      const title = text || titleAttr || href || "(untitled)";
      const bookmark = makeBookmark(title, href);
      bookmark.addDate = parseSeconds(a.getAttribute("ADD_DATE"));
      bookmark.lastModified = parseSeconds(a.getAttribute("LAST_MODIFIED"));
      bookmark.lastVisit = parseSeconds(a.getAttribute("LAST_VISIT"));
      const iconAttr = a.getAttribute("ICON") ?? a.getAttribute("ICON_URI");
      if (iconAttr) bookmark.icon = iconAttr;
      const tags = a.getAttribute("TAGS");
      if (tags) {
        const parsed = parseTags(tags);
        if (parsed.length) bookmark.tags = parsed;
      }
      const cover = a.getAttribute("DATA-COVER");
      if (cover) bookmark.cover = cover;
      const excerpt = a.getAttribute("DATA-EXCERPT");
      if (excerpt) bookmark.excerpt = excerpt;
      const important = a.getAttribute("DATA-IMPORTANT") ?? a.getAttribute("DATA-FAVORITE");
      if (important && important !== "false" && important !== "0") bookmark.favorite = true;
      if (a.getAttribute("DATA-BROKEN") === "true") bookmark.broken = true;
      const dd = directChild(dt, "DD");
      if (dd) {
        const note = ddText(dd);
        if (note) bookmark.note = note;
      }
      nodes.push(bookmark);
      last = bookmark;
    }
  }
  return nodes;
}

/**
 * Parse a full Netscape bookmarks HTML document into a forest of nodes.
 * Accepts inputs whose bookmark lists are direct children of <body> (the
 * common case) and gracefully handles a single nested root <DL>.
 */
export function parseNetscape(html: string): Node[] {
  const doc = new DOMParser().parseFromString(html, "text/html");
  const dls = Array.from(doc.body.querySelectorAll("dl"));

  // Prefer <DL> elements that sit directly under <body> (a document may list
  // several top-level lists). Otherwise fall back to the first <DL> found.
  let roots = dls.filter((dl) => dl.parentElement === doc.body);
  if (roots.length === 0) roots = dls.slice(0, 1);

  const nodes: Node[] = [];
  for (const dl of roots) {
    nodes.push(...parseDL(dl));
  }
  return nodes;
}

// ---------------------------------------------------------------------------
// Serializing
// ---------------------------------------------------------------------------

function escapeText(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function escapeAttr(value: string): string {
  return escapeText(value).replace(/"/g, "&quot;");
}

const now = () => Math.floor(Date.now() / 1000);

function attr(name: string, value: string | number | undefined | null): string {
  if (value === undefined || value === null || value === "") return "";
  return ` ${name}="${escapeAttr(String(value))}"`;
}

function serializeNode(node: Node, indent: number, out: string[]): void {
  const pad = "    ".repeat(indent);
  if (node.type === "folder") {
    const addDate = node.addDate ?? now();
    const lastModified = node.lastModified ?? addDate;
    out.push(
      `${pad}<DT><H3${attr("ADD_DATE", addDate)}${attr("LAST_MODIFIED", lastModified)}${attr(
        "DATA-COLOR",
        node.color,
      )}>${escapeText(node.title)}</H3>`,
    );
    if (node.note) out.push(`${pad}<DD>${escapeText(node.note)}`);
    out.push(`${pad}<DL><p>`);
    for (const child of node.children) {
      serializeNode(child, indent + 1, out);
    }
    out.push(`${pad}</DL><p>`);
  } else {
    const a =
      `<A HREF="${escapeAttr(node.url)}"` +
      attr("ADD_DATE", node.addDate ?? now()) +
      attr("LAST_MODIFIED", node.lastModified) +
      attr("LAST_VISIT", node.lastVisit) +
      attr("ICON", node.icon) +
      attr("TAGS", node.tags?.length ? node.tags.join(",") : undefined) +
      attr("DATA-COVER", node.cover) +
      attr("DATA-EXCERPT", node.excerpt) +
      (node.favorite ? ' DATA-IMPORTANT="true"' : "") +
      (node.broken ? ' DATA-BROKEN="true"' : "") +
      `>${escapeText(node.title)}</A>`;
    out.push(`${pad}<DT>${a}`);
    if (node.note) out.push(`${pad}<DD>${escapeText(node.note)}`);
  }
}

/** Serialize a forest of nodes to a Netscape bookmarks HTML document. */
export function serializeNetscape(nodes: Node[]): string {
  const out: string[] = [];
  out.push("<!DOCTYPE NETSCAPE-Bookmark-file-1>");
  out.push("<!-- This is an automatically generated file.");
  out.push("     It will be read and overwritten.");
  out.push("     DO NOT EDIT! -->");
  out.push('<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">');
  out.push("<TITLE>Bookmarks</TITLE>");
  out.push("<H1>Bookmarks Menu</H1>");
  out.push("");
  out.push("<DL><p>");
  for (const node of nodes) {
    serializeNode(node, 1, out);
  }
  out.push("</DL><p>");
  return out.join("\n") + "\n";
}
