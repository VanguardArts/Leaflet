// Leaflet — the filter menu: what can be filtered in a view, with counts, and
// how a choice is added to or removed from the search. Pure.

import type { ContentKind } from "./model";
import { matchNode, parseQuery, tokenize } from "./search";
import { detectKind, normalizeUrl } from "./urls";
import type { Item } from "./views";
import { locale, tr } from "./i18n";

export interface Facet {
  /** What is added to the search. */
  token: string;
  label: string;
  count: number;
  active: boolean;
}

export interface Facets {
  types: Facet[];
  attributes: Facet[];
  tags: Facet[];
  dates: Facet[];
}

export const MATCH_ANY = "match:or";

const TYPES: Record<Exclude<ContentKind, "link">, string> = { article: tr("Articles"), video: tr("Videos"), image: tr("Images"), document: tr("Documents"), audio: tr("Audio") };
const ATTRIBUTES: [string, string][] = [
  ["is:favorite", tr("Favorites")],
  ["is:noted", tr("With a note")],
  ["is:highlighted", tr("With highlights")],
  ["is:reminder", tr("With a reminder")],
  ["is:archived", tr("With a saved copy")],
  ["is:file", tr("Files")],
  ["is:untagged", tr("Without tags")],
  ["is:unvisited", tr("Never opened")],
  ["is:broken", tr("Broken links")],
  ["is:duplicate", tr("Duplicates")],
];

export const tagToken = (tag: string): string => (/[\s"]/.test(tag) ? `#"${tag.replace(/"/g, "")}"` : `#${tag}`);

const canonical = (token: string): string => JSON.stringify(parseQuery(token));

/** Is this exact choice part of the search? `tag:x` and `#x` are the same. */
export function hasToken(query: string, token: string): boolean {
  const c = canonical(token);
  return tokenize(query).some((t) => canonical(t) === c);
}

/** Add the choice to the search, or take it out. */
export function toggleToken(query: string, token: string): string {
  const c = canonical(token);
  const tokens = tokenize(query);
  const rest = tokens.filter((t) => canonical(t) !== c);
  return (rest.length < tokens.length ? rest : [...tokens, token]).join(" ");
}

const MAX_TAGS = 12;
const MAX_MONTHS = 6;

/** Count everything that can be filtered among `items`. Empty choices are left out. */
export function facetsOf(items: Item[], query: string, duplicateKeys: Set<string>): Facets {
  const count = new Map<string, number>();
  const tags = new Map<string, number>();
  const months = new Map<string, number>();
  const add = (map: Map<string, number>, key: string) => map.set(key, (map.get(key) ?? 0) + 1);
  const attributes = ATTRIBUTES.map(([token]) => [token, parseQuery(token)] as const);
  for (const { node, path } of items) {
    add(count, `type:${detectKind(node.url)}`);
    for (const [token, terms] of attributes) if (matchNode(node, terms, { path, duplicateKeys, urlKey: normalizeUrl })) add(count, token);
    for (const t of node.tags ?? []) add(tags, t);
    if (node.addDate) add(months, new Date(node.addDate * 1000).toISOString().slice(0, 7));
  }
  const facet = (token: string, label: string, n: number): Facet => ({ token, label, count: n, active: hasToken(query, token) });
  const keep = (f: Facet) => f.count > 0 || f.active;

  const years = new Map<string, number>();
  for (const [m, n] of months) years.set(m.slice(0, 4), (years.get(m.slice(0, 4)) ?? 0) + n);
  const newest = (map: Map<string, number>) => [...map].sort((a, b) => b[0].localeCompare(a[0]));
  const monthName = new Intl.DateTimeFormat(locale(), { month: "long", year: "numeric", timeZone: "UTC" });
  return {
    types: Object.entries(TYPES).map(([k, label]) => facet(`type:${k}`, label, count.get(`type:${k}`) ?? 0)).filter(keep),
    attributes: ATTRIBUTES.map(([token, label]) => facet(token, label, count.get(token) ?? 0)).filter(keep),
    tags: [...tags]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .map(([t, n]) => facet(tagToken(t), `#${t}`, n))
      .filter((f, i) => i < MAX_TAGS || f.active),
    dates: [
      ...newest(months).slice(0, MAX_MONTHS).map(([m, n]) => facet(`created:${m}`, monthName.format(new Date(`${m}-01T00:00:00Z`)), n)),
      ...newest(years).map(([y, n]) => facet(`created:${y}`, tr("All of {0}", y), n)),
    ],
  };
}
