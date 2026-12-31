// Leaflet — exact copies: one HTML file with the page's own layout, images and
// fonts inside it. Scripts are removed, and the file may load nothing at all.

import DOMPurify from "dompurify";

export interface Loader {
  styles(urls: string[]): Promise<Record<string, { finalUrl: string; text: string }>>;
  /** Images and fonts as data: URIs. */
  assets(urls: string[]): Promise<Record<string, string>>;
}

const POLICY = "default-src 'none'; img-src data:; font-src data:; style-src 'unsafe-inline'";
const LAZY = ["data-src", "data-original", "data-lazy-src", "data-actualsrc"];
const URL_IN_CSS = /url\(\s*(?:"([^"]*)"|'([^']*)'|([^)"'\s]*))\s*\)/gi;
const IMPORT = /@import\s+(?:url\(\s*)?["']?([^"')\s;]+)["']?\s*\)?([^;]*);/gi;
const MAX_FONTS = 40;

const absolute = (raw: string | null | undefined, base: string): string | null => {
  if (!raw) return null;
  try {
    const u = new URL(raw.trim(), base);
    return /^https?:$/.test(u.protocol) ? u.href : null;
  } catch {
    return null;
  }
};

const absoluteCss = (css: string, base: string): string =>
  css.replace(URL_IN_CSS, (all, a, b, c) => {
    const url = absolute(a ?? b ?? c, base);
    return url && !/^(data:|#)/i.test((a ?? b ?? c).trim()) ? `url("${url}")` : all;
  });

/** A font usually lists several formats; one is enough. */
const oneFontEach = (css: string): string =>
  css.replace(/@font-face\s*\{[^}]*\}/gi, (rule) => {
    const urls = [...rule.matchAll(URL_IN_CSS)].map((m) => m[1] ?? m[2] ?? m[3]);
    const best = urls.find((u) => /\.woff2(\?|$)/i.test(u)) ?? urls.find((u) => /\.woff(\?|$)/i.test(u)) ?? urls[0];
    if (!best || urls.length < 2) return rule;
    return rule.replace(/src\s*:[^;}]*(?:;|(?=\}))/gi, "").replace(/\}$/, `;src:url("${best}")}`);
  });

async function resolveImports(css: string, base: string, load: Loader, depth = 0): Promise<string> {
  // Addresses are made absolute first: each sheet has its own base.
  css = css.replace(/\/\*[\s\S]*?\*\//g, "");
  const found = [...css.matchAll(IMPORT)].map((m) => ({ all: m[0], url: absolute(m[1], base), media: m[2].trim() }));
  css = absoluteCss(css, base);
  if (!found.length) return css;
  const sheets = depth < 3 ? await load.styles([...new Set(found.map((f) => f.url).filter((u): u is string => !!u))]) : {};
  let head = "";
  for (const f of found) {
    const sheet = f.url ? sheets[f.url] : undefined;
    if (!sheet) continue;
    const text = await resolveImports(sheet.text, sheet.finalUrl, load, depth + 1);
    // "layer(…)" and "supports(…)" are left out; plain media lists are kept.
    head += f.media && !/layer|supports/i.test(f.media) ? `@media ${f.media}{${text}}\n` : text + "\n";
  }
  return head + css.replace(IMPORT, "");
}

/** Turn a page into one file that needs no network. */
export async function makeExact(html: string, url: string, load: Loader): Promise<string> {
  const doc = new DOMParser().parseFromString(html, "text/html");
  const base = absolute(doc.querySelector("base")?.getAttribute("href"), url) ?? url;
  doc.querySelectorAll("script, noscript, template, iframe, frame, object, embed, base, meta, audio, video source, picture source, input[type=hidden]").forEach((e) => e.remove());

  const links = [...doc.querySelectorAll<HTMLLinkElement>("link")];
  const sheetLinks = links.filter((l) => /\bstylesheet\b/i.test(l.rel) && !/\balternate\b/i.test(l.rel) && !l.hasAttribute("disabled"));
  const hrefs = new Map(sheetLinks.map((l) => [l, absolute(l.getAttribute("href"), base)]));
  const sheets = await load.styles([...new Set([...hrefs.values()].filter((u): u is string => !!u))]);
  for (const l of links) {
    const sheet = sheets[hrefs.get(l) ?? ""];
    if (sheet) {
      const style = doc.createElement("style");
      const media = l.getAttribute("media");
      // "print" is a common trick to load a sheet late; the page then sets "all".
      if (media && !(media === "print" && l.hasAttribute("onload"))) style.media = media;
      style.textContent = await resolveImports(sheet.text, sheet.finalUrl, load);
      l.replaceWith(style);
    } else l.remove();
  }
  const styles = [...doc.querySelectorAll("style")];
  for (const s of styles) s.textContent = oneFontEach(await resolveImports(s.textContent ?? "", base, load));

  for (const img of doc.querySelectorAll("img")) {
    const src = LAZY.map((a) => absolute(img.getAttribute(a), base)).find(Boolean) ?? absolute(img.getAttribute("src"), base);
    img.removeAttribute("srcset");
    img.removeAttribute("loading");
    if (src) img.setAttribute("src", src);
  }
  for (const v of doc.querySelectorAll("video")) {
    v.removeAttribute("src");
    const poster = absolute(v.getAttribute("poster"), base);
    if (poster) v.setAttribute("poster", poster);
  }
  for (const a of doc.querySelectorAll("a[href]")) {
    const href = absolute(a.getAttribute("href"), base);
    if (href) a.setAttribute("href", href);
    else a.removeAttribute("href");
  }
  const styled = [...doc.querySelectorAll<HTMLElement>("[style]")].filter((e) => /url\(/i.test(e.getAttribute("style")!));
  for (const e of styled) e.setAttribute("style", absoluteCss(e.getAttribute("style")!, base));

  // Collect everything that is still remote, then put it inside the file.
  const wanted = new Set<string>();
  const fonts = new Set<string>();
  const collect = (css: string) => {
    for (const rule of css.match(/@font-face\s*\{[^}]*\}/gi) ?? []) for (const m of rule.matchAll(URL_IN_CSS)) fonts.add(m[1] ?? m[2] ?? m[3]);
    for (const m of css.matchAll(URL_IN_CSS)) wanted.add(m[1] ?? m[2] ?? m[3]);
  };
  for (const e of doc.querySelectorAll("img[src], video[poster]")) wanted.add(e.getAttribute(e.tagName === "IMG" ? "src" : "poster")!);
  styles.forEach((s) => collect(s.textContent!));
  styled.forEach((e) => collect(e.getAttribute("style")!));
  [...fonts].slice(MAX_FONTS).forEach((f) => wanted.delete(f));
  const data = await load.assets([...wanted].filter((u) => /^https?:/i.test(u)));
  const inline = (css: string) =>
    css.replace(URL_IN_CSS, (all, a, b, c) => {
      const u = a ?? b ?? c;
      return /^https?:/i.test(u) ? `url("${data[u] ?? "data:,"}")` : all;
    });
  for (const e of doc.querySelectorAll("img[src], video[poster]")) {
    const attr = e.tagName === "IMG" ? "src" : "poster";
    const v = e.getAttribute(attr)!;
    if (/^https?:/i.test(v)) data[v] ? e.setAttribute(attr, data[v]) : e.removeAttribute(attr);
  }
  // "<" inside a sheet is written as an escape, so that it can't end the element.
  for (const s of styles) s.textContent = inline(s.textContent!).replace(/<(?=[/\w!])/g, "\\3c ");
  for (const e of styled) e.setAttribute("style", inline(e.getAttribute("style")!));

  const clean = DOMPurify.sanitize(doc.documentElement.outerHTML, {
    WHOLE_DOCUMENT: true,
    ADD_TAGS: ["style"],
    FORBID_TAGS: ["iframe", "object", "embed", "script", "base", "meta", "link"],
    FORBID_ATTR: ["srcdoc", "action", "formaction", "ping", "autofocus"],
    CUSTOM_ELEMENT_HANDLING: { tagNameCheck: /^[a-z][\w.]*-[\w.-]*$/, attributeNameCheck: /^(class|id|slot|part)$/, allowCustomizedBuiltInElements: false },
  });
  const head = `<head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${POLICY}">`;
  return (doc.doctype ? "<!doctype html>" : "") + clean.replace(/<head[^>]*>/i, () => head);
}

/** What the viewer shows. Links stay visible, but a frame must not follow them. */
export function forDisplay(html: string): string {
  const policy = `<meta http-equiv="Content-Security-Policy" content="${POLICY}">`;
  const extra = `<style>a[href],area[href]{pointer-events:none!important}</style>`;
  // Added again on every view: the file may come from a shared folder. It goes
  // before everything else, so nothing in the file can come first.
  const doctype = /^<!doctype html>/i.exec(html)?.[0] ?? "";
  return `${doctype}<head>${policy}${extra}${html.slice(doctype.length)}`;
}
