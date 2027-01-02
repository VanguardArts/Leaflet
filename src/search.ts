// Leaflet — search query language.
//
//   rust async             all words must appear (title, URL, note, excerpt, tags)
//   "exact phrase"         phrase match
//   #tag  tag:"two words"  has tag (prefix "#" or "tag:")
//   site:github.com        domain (sub-domains included)
//   type:video             link | article | video | image | document | audio
//   is:favorite            also is:fav, is:starred, is:broken, is:untagged,
//                          is:duplicate, is:unvisited, is:noted,
//                          is:highlighted, is:archived, is:reminder, is:file
//   in:"Reading list"      inside a collection whose name contains the text
//   after:2024-01-01  before:2024-06-30   added date
//   created:2024-05        added in that year, month or day; also >, < before it
//   updated:>2024-05-01    last changed, in the same way
//   title:word             only in the title; also note:, link:, excerpt:,
//                          highlight: and info: (title or description)
//   match:or               any of the words and filters is enough
//   -word  -#tag  -site:x  negate any term
//
// Next to plain words, a filter also matches where it is written out: searching
// for a title such as "Question #12 – Heart" finds it without a tag "12".
//
// Everything is case-insensitive. Raindrop's own operators work too, such as
// lastUpdate:, file:true, notag:true, reminder:true and cache.status:ready.

import type { ContentKind, Node } from "./model";
import { detectKind, domainOf } from "./urls";

export type TermField = "text" | "tag" | "site" | "type" | "is" | "in" | "after" | "before" | "created" | "updated" | "title" | "info" | "note" | "link" | "excerpt" | "highlight" | "match";

export interface Term {
  field: TermField;
  value: string;
  negate: boolean;
  /**
   * Next to plain words: a filter as typed, which also matches as text, or for
   * an excluded term the whole query, which a title may contain as it is.
   */
  literal?: string;
}

const FIELDS = new Set(["tag", "site", "type", "is", "in", "after", "before", "created", "updated", "title", "info", "note", "link", "excerpt", "highlight", "match"]);

/** Raindrop's names for things Leaflet calls differently. */
const SAME: Record<string, string> = {
  "file:true": "is:file",
  "notag:true": "is:untagged",
  "reminder:true": "is:reminder",
  "important:true": "is:favorite",
  "cache.status:ready": "is:archived",
  "❤": "is:favorite",
  "❤️": "is:favorite",
};

/** Typed and typographic dashes, quotes and spaces count as the same. Keeps the length. */
export function fold(s: string): string {
  return s.toLowerCase().replace(TYPOGRAPHIC, (c) => (/[\u2018\u2019]/.test(c) ? "'" : /[\u201c\u201d]/.test(c) ? '"' : /[\u00a0\u2009\u202f]/.test(c) ? " " : "-"));
}
const TYPOGRAPHIC = /[\u2010-\u2015\u2212\u2018\u2019\u201c\u201d\u00a0\u2009\u202f]/g;

/** Tokenize respecting double quotes; `key:"a b"` stays one token. */
export function tokenize(q: string): string[] {
  const tokens: string[] = [];
  const re = /(-?(?:[a-z]+:|#)?"[^"]*"?)|(\S+)/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(q))) tokens.push(m[0]);
  return tokens;
}

export function parseQuery(q: string): Term[] {
  const terms: Term[] = [];
  for (let tok of tokenize(q.replace(/[\u201c\u201d]/g, '"'))) {
    if (fold(tok) === "-") continue; // a dash between words
    let negate = false;
    if (tok.startsWith("-") && tok.length > 1) {
      negate = true;
      tok = tok.slice(1);
    }
    const typed = fold(tok);
    tok = SAME[tok.toLowerCase()] ?? tok.replace(/^lastupdate:/i, "updated:");
    let field: TermField = "text";
    let value = tok;
    const colon = tok.indexOf(":");
    if (tok.startsWith("#") && tok.length > 1) {
      field = "tag";
      value = tok.slice(1);
    } else if (colon > 0 && FIELDS.has(tok.slice(0, colon).toLowerCase())) {
      field = tok.slice(0, colon).toLowerCase() as TermField;
      value = tok.slice(colon + 1);
    }
    value = value.replace(/^"|"$/g, "").trim().toLowerCase();
    if (field === "text") value = fold(value);
    if (!value) continue;
    if (negate) terms.push({ field, value, negate, literal: fold(q.trim()) });
    else terms.push(field === "text" || field === "match" ? { field, value, negate } : { field, value, negate, literal: typed });
  }
  // On its own, a filter is only a filter.
  if (!terms.some((t) => t.field === "text" && !t.negate)) for (const t of terms) delete t.literal;
  return terms;
}

/** Plain-text terms, for highlighting. */
export function highlightTerms(terms: Term[]): string[] {
  return terms.flatMap((t) => (t.negate ? [] : t.field === "text" || t.field === "title" ? [t.value] : t.literal ? [t.literal] : []));
}

function parseDate(value: string): number | null {
  const t = Date.parse(value);
  return Number.isNaN(t) ? null : Math.floor(t / 1000);
}

/** Start and end, in seconds, of "2024", "2024-05" or "2024-05-17" (UTC). */
function period(value: string): [number, number] | null {
  const m = /^(\d{4})(?:-(\d\d?)(?:-(\d\d?))?)?$/.exec(value);
  if (!m) return null;
  const [y, mo, d] = [+m[1], m[2] ? +m[2] - 1 : 0, m[3] ? +m[3] : 1];
  const end = m[3] ? Date.UTC(y, mo, d + 1) : m[2] ? Date.UTC(y, mo + 1, 1) : Date.UTC(y + 1, 0, 1);
  return [Date.UTC(y, mo, d) / 1000, end / 1000];
}

function inPeriod(time: number | undefined, value: string): boolean {
  const p = period(value.replace(/^[<>]/, ""));
  if (!p || !time) return false;
  if (value[0] === ">") return time >= p[1];
  if (value[0] === "<") return time < p[0];
  return time >= p[0] && time < p[1];
}

export interface MatchContext {
  /** Ancestor folders of the node. */
  path: Node[];
  /** Normalized URLs that occur more than once. */
  duplicateKeys?: Set<string>;
  /** Normalizer, supplied by the caller to avoid recomputation. */
  urlKey?: (url: string) => string;
  /** Hits inside saved page copies: term → bookmark ids. */
  contentHits?: Map<string, Set<string>>;
}

const inText = (node: Node, v: string): boolean => {
  const has = (s: string | undefined) => !!s && fold(s).includes(v);
  return has(node.title) || has(node.url) || has(node.note) || has(node.excerpt) || !!node.tags?.some(has) || !!node.highlights?.some((x) => has(x.text) || has(x.note));
};

function testTerm(node: Node, term: Term, ctx: MatchContext): boolean {
  const v = term.value;
  const typed = fold(v);
  const has = (s: string | undefined) => !!s && fold(s).includes(typed);
  switch (term.field) {
    case "match":
      return true;
    case "title":
      return has(node.title);
    case "info":
      return has(node.title) || has(node.excerpt);
    case "note":
      return has(node.note);
    case "link":
      return has(node.url);
    case "excerpt":
      return has(node.excerpt);
    case "highlight":
      return !!node.highlights?.some((x) => has(x.text) || has(x.note));
    case "created":
      return inPeriod(node.addDate, v);
    case "updated":
      return inPeriod(node.lastModified ?? node.addDate, v);
    case "text":
      return inText(node, v) || !!ctx.contentHits?.get(v)?.has(node.id);
    case "tag":
      return (node.tags ?? []).some((t) => t === v || t.startsWith(v + "/"));
    case "site": {
      const d = domainOf(node.url);
      return d === v || d.endsWith("." + v) || (v.length > 2 && d.includes(v));
    }
    case "type":
      return node.type === "bookmark" && detectKind(node.url) === (v as ContentKind);
    case "in":
      return ctx.path.some((f) => f.title.toLowerCase().includes(v));
    case "after":
    case "before": {
      const d = parseDate(v);
      if (d === null || !node.addDate) return false;
      return term.field === "after" ? node.addDate >= d : node.addDate <= d + 86399;
    }
    case "is":
      switch (v) {
        case "favorite":
        case "fav":
        case "starred":
        case "important":
          return !!node.favorite;
        case "broken":
        case "dead":
          return !!node.broken;
        case "untagged":
          return !node.tags || node.tags.length === 0;
        case "noted":
        case "note":
          return !!node.note;
        case "highlighted":
          return !!node.highlights?.length;
        case "archived":
        case "saved":
          return !!node.archivedAt;
        case "reminder":
          return !!node.remindAt;
        case "file":
          return !!node.file;
        case "unvisited":
          return !node.lastVisit;
        case "duplicate":
        case "dupe":
          return !!ctx.duplicateKeys && !!ctx.urlKey && ctx.duplicateKeys.has(ctx.urlKey(node.url));
        default:
          return false;
      }
  }
}

const isMatchAny = (t: Term): boolean => t.field === "match" && t.value === "or" && !t.negate;

/**
 * True when the node satisfies every term, or any of them with match:or.
 * What is excluded with "-" stays excluded either way.
 */
export function matchNode(node: Node, terms: Term[], ctx: MatchContext): boolean {
  const any = terms.some(isMatchAny);
  let wanted = false;
  let found = false;
  for (const term of terms) {
    if (term.field === "match") continue;
    const hit = term.negate
      ? testTerm(node, term, ctx) && !(term.literal && fold(node.title).includes(term.literal))
      : testTerm(node, term, ctx) || (!!term.literal && inText(node, term.literal));
    if (any && !term.negate) {
      wanted = true;
      found ||= hit;
    } else if (hit === term.negate) return false;
  }
  return !wanted || found;
}
