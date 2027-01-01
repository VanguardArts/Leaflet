// Leaflet — turning a web page into a clean, readable copy.

import { Readability } from "@mozilla/readability";
import DOMPurify from "dompurify";

export interface PageCopy {
  url: string;
  title: string;
  byline?: string;
  siteName?: string;
  /** Sanitized article HTML. */
  html: string;
  /** Text of the whole page, for searching. */
  text: string;
  /** Seconds since epoch. */
  savedAt: number;
}

/** Where the browser extension puts what is said in a video. */
export const TRANSCRIPT_ID = "leaflet-transcript";

const MAX_TEXT = 400_000;
const LAZY = ["data-src", "data-original", "data-lazy-src", "data-actualsrc"];

const webUrl = (raw: string | null, base: string): string | null => {
  if (!raw) return null;
  try {
    const u = new URL(raw.trim(), base);
    return u.protocol === "http:" || u.protocol === "https:" ? u.href : null;
  } catch {
    return null;
  }
};

const TAGS =
  "a abbr article aside b blockquote br caption cite code col colgroup dd del details dfn div dl dt em figcaption figure footer h1 h2 h3 h4 h5 h6 header hr i img ins kbd li main mark ol p picture pre q s samp section small span strong sub summary sup table tbody td tfoot th thead time tr u ul var wbr".split(" ");

/** Clean untrusted HTML down to plain article markup. */
export function sanitize(html: string): string {
  return DOMPurify.sanitize(html, { ALLOWED_TAGS: TAGS, ALLOWED_ATTR: ["href", "src", "alt", "title", "colspan", "rowspan", "lang", "dir", "start"], ALLOW_DATA_ATTR: false, ALLOW_ARIA_ATTR: false });
}

export function makeCopy(html: string, url: string, savedAt: number): PageCopy {
  const doc = new DOMParser().parseFromString(html, "text/html");
  const base = webUrl(doc.querySelector("base")?.getAttribute("href") ?? null, url) ?? url;
  doc.querySelectorAll("script, style, noscript, template").forEach((e) => e.remove());
  for (const img of doc.querySelectorAll("img")) {
    const src = LAZY.map((a) => webUrl(img.getAttribute(a), base)).find(Boolean) ?? webUrl(img.getAttribute("src"), base);
    if (src) img.setAttribute("src", src);
    else img.remove();
  }
  for (const a of doc.querySelectorAll("a[href]")) {
    const href = webUrl(a.getAttribute("href"), base);
    if (href) a.setAttribute("href", href);
    else a.removeAttribute("href");
  }
  // Separate blocks, so that words of neighbouring elements do not join up.
  const text = blockText(doc.body).slice(0, MAX_TEXT);
  const title = doc.querySelector('meta[property="og:title"]')?.getAttribute("content")?.trim() || doc.title.trim() || url;
  // The reader view would drop it as something beside the article.
  const transcript = doc.getElementById(TRANSCRIPT_ID);
  transcript?.remove();
  const fallback = doc.body.innerHTML;
  const article = new Readability(doc.cloneNode(true) as Document, { charThreshold: 250 }).parse();
  const copy: PageCopy = { url, title: article?.title?.trim() || title, html: sanitize((article?.content || fallback) + (transcript?.innerHTML ?? "")), text, savedAt };
  if (article?.byline) copy.byline = article.byline.trim().slice(0, 200);
  if (article?.siteName) copy.siteName = article.siteName.trim().slice(0, 200);
  return copy;
}

const BLOCK = /^(P|DIV|LI|H[1-6]|TR|TD|TH|SECTION|ARTICLE|HEADER|FOOTER|BLOCKQUOTE|PRE|BR|DT|DD|FIGCAPTION|UL|OL|TABLE|NAV|MAIN|ASIDE)$/;

/** Text with a space between blocks, but none inside a word that is partly bold. */
export function blockText(root: HTMLElement): string {
  const parts: string[] = [];
  const visit = (n: ChildNode) => {
    if (n.nodeType === 3) parts.push((n as Text).data);
    else if (n.nodeType === 1) {
      const block = BLOCK.test((n as Element).tagName);
      if (block) parts.push(" ");
      n.childNodes.forEach(visit);
      if (block) parts.push(" ");
    }
  };
  root.childNodes.forEach(visit);
  return parts.join("").replace(/\s+/g, " ").trim();
}

/** Addresses of the remote images in a copy. */
export function remoteImages(html: string): string[] {
  const doc = new DOMParser().parseFromString(html, "text/html");
  return [...new Set([...doc.querySelectorAll("img")].map((i) => i.getAttribute("src") ?? "").filter((s) => /^https?:/i.test(s)))];
}

/** Put downloaded images inside the copy, so it works offline. */
export function inlineImages(html: string, images: Record<string, string>): string {
  const doc = new DOMParser().parseFromString(html, "text/html");
  for (const img of doc.querySelectorAll("img")) {
    const data = images[img.getAttribute("src") ?? ""];
    if (data?.startsWith("data:image/")) img.setAttribute("src", data);
  }
  return doc.body.innerHTML;
}
