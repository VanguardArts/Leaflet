// Leaflet extension — its texts in the language of the browser. As in the app,
// English is the source and the key; see ../locales.

import de from "../locales/de.json";
import es from "../locales/es.json";
import fr from "../locales/fr.json";

const LANGUAGES: Record<string, Record<string, string>> = { de, es, fr };
const lang = (globalThis.chrome?.i18n?.getUILanguage() ?? "en").toLowerCase().split("-")[0];
const texts = LANGUAGES[lang] ?? {};

/** Translate; {0}, {1}… stand for the further arguments. */
export const t = (text: string, ...args: unknown[]): string => (texts[text] ?? text).replace(/\{(\d)\}/g, (_, i) => String(args[+i] ?? ""));

const ATTRIBUTES = ["placeholder", "aria-label", "title"];

/** The text of an element, with {0}, {1}… for the elements inside it. */
export function textOf(e: Element): string {
  let n = 0;
  const all = [...e.childNodes].map((c) => (c.nodeType === Node.TEXT_NODE ? c.textContent : c.nodeType === Node.ELEMENT_NODE ? `{${n++}}` : ""));
  const text = all.join("").replace(/\s+/g, " ").trim();
  return /\p{L}{2}/u.test(text.replace(/\{\d\}/g, "")) ? text : "";
}

/** Translate what is written in the page itself. */
export function translatePage(root: Element = document.documentElement): void {
  if (!LANGUAGES[lang]) return;
  document.documentElement.lang = lang;
  for (const e of root.querySelectorAll("body *:not(script)")) {
    for (const a of ATTRIBUTES) if (e.hasAttribute(a)) e.setAttribute(a, t(e.getAttribute(a)!));
    const own = texts[textOf(e)];
    if (!own) continue;
    const inside = [...e.children];
    e.replaceChildren(...own.split(/(\{\d\})/).filter(Boolean).map((part) => (/^\{\d\}$/.test(part) ? inside[+part[1]] : part)));
  }
}
