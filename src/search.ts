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
//   -word  -#tag  -site:x  negate any term
//
// Everything is case-insensitive.

import type { ContentKind, Node } from "./model";
import { detectKind, domainOf } from "./urls";

export type TermField = "text" | "tag" | "site" | "type" | "is" | "in" | "after" | "before";

export interface Term {
  field: TermField;
  value: string;
  negate: boolean;
}

const FIELDS = new Set(["tag", "site", "type", "is", "in", "after", "before"]);

/** Tokenize respecting double quotes; `key:"a b"` stays one token. */
function tokenize(q: string): string[] {
  const tokens: string[] = [];
  const re = /(-?(?:[a-z]+:)?"[^"]*"?)|(\S+)/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(q))) tokens.push(m[0]);
  return tokens;
}

export function parseQuery(q: string): Term[] {
  const terms: Term[] = [];
  for (let tok of tokenize(q)) {
    let negate = false;
    if (tok.startsWith("-") && tok.length > 1) {
      negate = true;
      tok = tok.slice(1);
    }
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
    if (!value) continue;
    terms.push({ field, value, negate });
  }
  return terms;
}

/** Plain-text terms, for highlighting. */
export function highlightTerms(terms: Term[]): string[] {
  return terms.filter((t) => t.field === "text" && !t.negate).map((t) => t.value);
}

function parseDate(value: string): number | null {
  const t = Date.parse(value);
  return Number.isNaN(t) ? null : Math.floor(t / 1000);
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

function testTerm(node: Node, term: Term, ctx: MatchContext): boolean {
  const v = term.value;
  switch (term.field) {
    case "text": {
      const has = (s: string | undefined) => !!s && s.toLowerCase().includes(v);
      return (
        has(node.title) ||
        has(node.url) ||
        has(node.note) ||
        has(node.excerpt) ||
        !!node.tags?.some(has) ||
        !!node.highlights?.some((x) => has(x.text) || has(x.note)) ||
        !!ctx.contentHits?.get(v)?.has(node.id)
      );
    }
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

/** True when the node satisfies every term (AND semantics). */
export function matchNode(node: Node, terms: Term[], ctx: MatchContext): boolean {
  for (const term of terms) {
    const hit = testTerm(node, term, ctx);
    if (hit === term.negate) return false;
  }
  return true;
}
