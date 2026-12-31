// Leaflet — URL helpers: normalization (for duplicate detection), domains,
// and content-type detection.

import type { ContentKind } from "./model";

/** Remember results: the same URLs are looked at on every render. */
function memo<T>(fn: (raw: string) => T): (raw: string) => T {
  const cache = new Map<string, T>();
  return (raw) => {
    const hit = cache.get(raw);
    if (hit !== undefined) return hit;
    if (cache.size > 200_000) cache.clear();
    const value = fn(raw);
    cache.set(raw, value);
    return value;
  };
}

const TRACKING_PARAMS = /^(utm_[a-z]+|fbclid|gclid|dclid|msclkid|mc_cid|mc_eid|igshid|yclid|_hsenc|_hsmi|ref_src|si)$/i;

/** Parse a URL, tolerating a missing scheme. Returns null if hopeless. */
export function safeUrl(raw: string): URL | null {
  const s = raw.trim();
  if (!s) return null;
  try {
    return new URL(s);
  } catch {
    try {
      return new URL(`https://${s}`);
    } catch {
      return null;
    }
  }
}

/** Ensure a user-typed URL has a scheme. */
export function withScheme(raw: string): string {
  const s = raw.trim();
  if (!s) return s;
  if (/^[a-z][a-z0-9+.-]*:/i.test(s)) return s;
  return `https://${s}`;
}

/** The first web address in a text, as other apps share them. */
export function findUrl(text: string): string | null {
  const found = /https?:\/\/[^\s<>"]+/i.exec(text)?.[0];
  if (!found) return null;
  // Punctuation that belongs to the sentence, not to the address.
  let url = found.replace(/[.,;:!?'”’»]+$/, "");
  while (url.endsWith(")") && url.split(")").length > url.split("(").length) url = url.slice(0, -1);
  return url;
}

/** Hostname without a leading "www.", or "" when the URL can't be parsed. */
export const domainOf = memo((raw: string): string => {
  const u = safeUrl(raw);
  if (!u || !u.hostname) return "";
  return u.hostname.replace(/^www\./i, "").toLowerCase();
});

/**
 * Canonical form used to detect duplicates: lowercase host without "www.",
 * http/https merged, no fragment, no tracking params, sorted query, no
 * trailing slash.
 */
export const normalizeUrl = memo((raw: string): string => {
  const u = safeUrl(raw);
  if (!u) return raw.trim().toLowerCase();
  if (u.protocol !== "http:" && u.protocol !== "https:") return u.href;
  const params = [...u.searchParams.entries()]
    .filter(([k]) => !TRACKING_PARAMS.test(k))
    .sort((a, b) => (a[0] === b[0] ? a[1].localeCompare(b[1]) : a[0].localeCompare(b[0])));
  const query = params.length
    ? "?" + params.map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join("&")
    : "";
  const host = u.hostname.replace(/^www\./i, "").toLowerCase();
  const port = u.port ? `:${u.port}` : "";
  const path = u.pathname.replace(/\/+$/, "");
  return `${host}${port}${path}${query}`;
});

const VIDEO_HOSTS = /(^|\.)(youtube\.com|youtu\.be|vimeo\.com|twitch\.tv|dailymotion\.com|tiktok\.com|nebula\.tv|peertube\.[a-z]+)$/i;
const AUDIO_HOSTS = /(^|\.)(soundcloud\.com|spotify\.com|bandcamp\.com|podcasts\.apple\.com)$/i;
const ARTICLE_HOSTS = /(^|\.)(medium\.com|substack\.com|dev\.to|wikipedia\.org|news\.ycombinator\.com|hashnode\.dev|nytimes\.com|theguardian\.com|bbc\.co\.uk|arstechnica\.com)$/i;

/** Best-effort content type from the URL alone. */
export const detectKind = memo((raw: string): ContentKind => {
  const u = safeUrl(raw);
  if (!u) return "link";
  const host = u.hostname.toLowerCase();
  const path = u.pathname.toLowerCase();
  if (/\.(png|jpe?g|gif|webp|avif|svg|bmp)$/.test(path)) return "image";
  if (/\.(pdf|docx?|xlsx?|pptx?|odt|ods|odp|epub|txt|md|csv)$/.test(path)) return "document";
  if (/\.(mp4|webm|mkv|mov|avi)$/.test(path) || VIDEO_HOSTS.test(host)) return "video";
  if (/\.(mp3|ogg|flac|wav|m4a|opus)$/.test(path) || AUDIO_HOSTS.test(host)) return "audio";
  if (ARTICLE_HOSTS.test(host) || /\/(blog|posts?|articles?|news)\//.test(path) || /\/\d{4}\/\d{2}\//.test(path)) {
    return "article";
  }
  return "link";
});

/** The site's own favicon location (no third-party favicon service). */
export function faviconUrl(raw: string): string | null {
  const u = safeUrl(raw);
  if (!u || (u.protocol !== "http:" && u.protocol !== "https:")) return null;
  return `${u.protocol}//${u.host}/favicon.ico`;
}

/** True for URLs that the link checker / metadata fetcher can request. */
export function isWebUrl(raw: string): boolean {
  const u = safeUrl(raw);
  return !!u && (u.protocol === "http:" || u.protocol === "https:") && raw.trim().length > 8;
}
