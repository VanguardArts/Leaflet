// Leaflet — bridge to native (Tauri) commands with graceful browser fallbacks.

import { invoke } from "@tauri-apps/api/core";
import { tr } from "./i18n";

export function isTauri(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

/** The Android app: no browser extension, no updater, and files are handles. */
export function isAndroid(): boolean {
  return isTauri() && /android/i.test(navigator.userAgent);
}

// ---------------------------------------------------------------------------
// Library storage
// ---------------------------------------------------------------------------

const LS_LIBRARY = "leaflet.library.json";
/** Legacy (≤ 0.3) autosave key: Netscape HTML. */
export const LS_LEGACY_HTML = "leaflet.bookmarks.html";

export async function loadLibraryText(): Promise<string | null> {
  if (isTauri()) {
    try {
      const text = await invoke<string | null>("load_library");
      if (text) return text;
    } catch (e) {
      console.warn("load_library failed, falling back to localStorage", e);
    }
  }
  try {
    return localStorage.getItem(LS_LIBRARY);
  } catch {
    return null;
  }
}

export async function saveLibraryText(json: string): Promise<void> {
  if (isTauri()) {
    await invoke("save_library", { json });
    return;
  }
  localStorage.setItem(LS_LIBRARY, json);
}

export async function listBackups(): Promise<string[]> {
  if (!isTauri()) return [];
  return invoke<string[]>("list_backups");
}

/** Write today's backup into a folder the user picked (desktop only). */
export async function writeBackup(folder: string, json: string): Promise<void> {
  if (isTauri() && !isAndroid()) await native("write_backup", { folder, json });
}

export async function readBackup(name: string): Promise<string> {
  return invoke<string>("read_backup", { name });
}

export async function dataDir(): Promise<string | null> {
  if (!isTauri()) return null;
  try {
    return await invoke<string>("data_dir");
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Metadata
// ---------------------------------------------------------------------------

export interface PageMeta {
  title?: string;
  description?: string;
  cover?: string;
  icon?: string;
  finalUrl?: string;
  status?: number;
}

interface PageResponse {
  status: number;
  finalUrl: string;
  contentType: string;
  body: string;
}

function absolutize(href: string | null | undefined, base: string): string | undefined {
  if (!href) return undefined;
  try {
    const u = new URL(href.trim(), base);
    return u.protocol === "http:" || u.protocol === "https:" || u.protocol === "data:" ? u.href : undefined;
  } catch {
    return undefined;
  }
}

/** Extract title / description / cover / favicon from an HTML document. */
export function extractMeta(html: string, baseUrl: string): PageMeta {
  const doc = new DOMParser().parseFromString(html, "text/html");
  const base = absolutize(doc.querySelector("base[href]")?.getAttribute("href"), baseUrl) ?? baseUrl;
  const meta = (...keys: string[]): string | undefined => {
    for (const k of keys) {
      const el = doc.querySelector(`meta[property="${k}" i], meta[name="${k}" i]`);
      const v = el?.getAttribute("content")?.trim();
      if (v) return v;
    }
    return undefined;
  };
  const title = meta("og:title", "twitter:title") ?? doc.querySelector("title")?.textContent?.trim() ?? undefined;
  const description = meta("og:description", "twitter:description", "description");
  const cover = absolutize(meta("og:image", "og:image:url", "twitter:image", "twitter:image:src"), base);
  // Prefer the largest declared icon.
  const icons = Array.from(doc.querySelectorAll<HTMLLinkElement>('link[rel~="icon" i], link[rel="apple-touch-icon" i]'))
    .map((l) => {
      const size = Number.parseInt((l.getAttribute("sizes") ?? "").split("x")[0], 10) || 16;
      return { href: l.getAttribute("href"), size };
    })
    .sort((a, b) => b.size - a.size);
  const icon = absolutize(icons[0]?.href, base) ?? absolutize("/favicon.ico", base);
  const clean = (s?: string) => s?.replace(/\s+/g, " ").trim() || undefined;
  return { title: clean(title), description: clean(description), cover, icon };
}

/** Run a native command, which a plain browser doesn't have. */
export async function native<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  if (!isTauri()) throw new Error(tr("This needs the Leaflet app."));
  return invoke<T>(command, args);
}

/** Download a whole page, to save a copy of it. */
/** The link leads to something else, such as a PDF. */
export class NotAPage extends Error {
  constructor(readonly kind: string) {
    super(tr("That link is not a web page"));
  }
}

export async function fetchFullPage(url: string): Promise<{ html: string; finalUrl: string }> {
  const page = await native<PageResponse>("fetch_page", { url, full: true });
  if (page.status >= 400) throw new Error(tr("The site answered with error {0}", page.status));
  if (!page.body) throw new NotAPage(page.contentType);
  return { html: page.body, finalUrl: page.finalUrl || url };
}

/** Fetch metadata for a URL. Returns {} when unavailable (e.g. in a browser). */
export async function fetchMeta(url: string): Promise<PageMeta> {
  if (!isTauri()) return {};
  const page = await invoke<PageResponse>("fetch_page", { url });
  const meta = page.body ? extractMeta(page.body, page.finalUrl || url) : {};
  return { ...meta, finalUrl: page.finalUrl, status: page.status };
}

// ---------------------------------------------------------------------------
// Link checking
// ---------------------------------------------------------------------------

export interface LinkStatus {
  url: string;
  status: number;
  ok: boolean;
  finalUrl?: string;
  error?: string;
  /** "address" when the site does not exist (any more). */
  reason?: string;
}

export async function checkLinks(urls: string[]): Promise<LinkStatus[]> {
  if (!isTauri()) throw new Error(tr("Link checking needs the Leaflet app."));
  return invoke<LinkStatus[]>("check_links", { urls });
}
