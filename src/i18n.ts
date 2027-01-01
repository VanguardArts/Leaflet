// Leaflet — the language of the interface. English is the source: every text
// is looked up by its English wording, and shown in English when a language
// lacks it. Languages are in src/locales; see CONTRIBUTING.md to add one.

export const LANGUAGES: Record<string, string> = {
  en: "English",
  de: "Deutsch",
  es: "Español",
  fr: "Français",
};

const files = import.meta.glob<{ default: Record<string, string> }>("./locales/*.json");

let texts: Record<string, string> = {};
let current = "en";
let chosen: string | undefined;
let forms: string[] = [];
let rules = new Intl.PluralRules("en");

/** The first of these languages that Leaflet speaks. */
export function pickLanguage(wanted: readonly string[]): string {
  return wanted.map((w) => w.toLowerCase().split("-")[0]).find((w) => w in LANGUAGES) ?? "en";
}

/** Must finish before the rest of the app is loaded. `wanted` is "" to follow the system. */
export async function loadLanguage(wanted: string): Promise<void> {
  const lang = wanted in LANGUAGES ? wanted : pickLanguage(navigator.languages ?? [navigator.language]);
  // A language the user picked also decides how dates and numbers look.
  chosen = wanted in LANGUAGES ? wanted : undefined;
  const load = files[`./locales/${lang}.json`];
  setTexts(lang, load ? (await load()).default : {});
  document.documentElement.lang = lang;
}

export function setTexts(lang: string, t: Record<string, string>): void {
  texts = t;
  current = lang;
  rules = new Intl.PluralRules(lang);
  const has = rules.resolvedOptions().pluralCategories;
  forms = ["one", "two", "few", "many", "other"].filter((c) => has.includes(c as Intl.LDMLPluralRule));
}

/** The language the interface is in. */
export const language = (): string => current;

/** For toLocaleString and the like; undefined means as the system has it. */
export const locale = (): string | undefined => chosen;

const fill = (s: string, args: unknown[]): string => s.replace(/\{(\d)\}/g, (_, i) => String(args[+i] ?? ""));

/** Translate; {0}, {1}… stand for the further arguments. */
export const tr = (text: string, ...args: unknown[]): string => fill(texts[text] ?? text, args);

/**
 * Translate a text that depends on a number, which is {0}. Languages list their
 * forms with "|" between them, under the English plural.
 */
export function trn(n: number, one: string, many: string, ...args: unknown[]): string {
  const all = [n.toLocaleString(locale()), ...args];
  const own = texts[many]?.split("|");
  if (!own) return fill(n === 1 ? one : many, all);
  const at = forms.indexOf(rules.select(n));
  return fill(own.length === forms.length ? own[at] : n === 1 || (at === 0 && forms[0] === "one") ? own[0] : own[own.length - 1], all);
}
