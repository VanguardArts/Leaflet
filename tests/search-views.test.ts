import { describe, expect, it } from "vitest";
import { highlightTerms, parseQuery, matchNode } from "../src/search";
import { highlight } from "../src/ui";
import { detectKind, domainOf, normalizeUrl, withScheme } from "../src/urls";
import { facetsOf, hasToken, toggleToken } from "../src/filters";
import { computeItems, smartCounts } from "../src/views";
import { makeBookmark, makeFolder, parseTags, type Library } from "../src/model";

describe("urls", () => {
  it("normalizes for duplicate detection", () => {
    const a = normalizeUrl("https://www.Example.com/path/?b=2&a=1&utm_source=x#frag");
    const b = normalizeUrl("http://example.com/path?a=1&b=2");
    expect(a).toBe(b);
    expect(normalizeUrl("https://example.com/other")).not.toBe(a);
  });

  it("extracts domains and adds schemes", () => {
    expect(domainOf("https://www.github.com/x")).toBe("github.com");
    expect(domainOf("not a url ::")).toBe("");
    expect(withScheme("example.com")).toBe("https://example.com");
    expect(withScheme("mailto:a@b.c")).toBe("mailto:a@b.c");
  });

  it("detects content kinds", () => {
    expect(detectKind("https://youtu.be/abc")).toBe("video");
    expect(detectKind("https://x.test/paper.pdf")).toBe("document");
    expect(detectKind("https://x.test/cat.JPG")).toBe("image");
    expect(detectKind("https://blog.test/2024/05/hello")).toBe("article");
    expect(detectKind("https://open.spotify.com/track/1")).toBe("audio");
    expect(detectKind("https://example.com")).toBe("link");
  });
});

describe("query language", () => {
  it("parses operators, phrases and negation", () => {
    expect(parseQuery('rust "async book" #web tag:"two words" -site:x.com is:fav')).toEqual([
      { field: "text", value: "rust", negate: false },
      { field: "text", value: "async book", negate: false },
      { field: "tag", value: "web", negate: false, literal: "#web" },
      { field: "tag", value: "two words", negate: false, literal: 'tag:"two words"' },
      { field: "site", value: "x.com", negate: true, literal: 'rust "async book" #web tag:"two words" -site:x.com is:fav' },
      { field: "is", value: "fav", negate: false, literal: "is:fav" },
    ]);
  });

  it("matches across fields", () => {
    const b = makeBookmark("The Rust Book", "https://doc.rust-lang.org/book/");
    b.tags = ["rust", "docs"];
    b.note = "great for async";
    b.addDate = Date.parse("2024-03-10") / 1000;
    const m = (q: string) => matchNode(b, parseQuery(q), { path: [] });
    expect(m("rust book")).toBe(true);
    expect(m("async")).toBe(true);
    expect(m("#docs")).toBe(true);
    expect(m("-#docs")).toBe(false);
    expect(m("site:rust-lang.org")).toBe(true);
    expect(m("site:github.com")).toBe(false);
    expect(m("after:2024-01-01 before:2024-12-31")).toBe(true);
    expect(m("before:2024-03-01")).toBe(false);
    expect(m("is:untagged")).toBe(false);
    expect(m("is:favorite")).toBe(false);
    expect(m("python")).toBe(false);
  });
});

describe("searching for a title as it is written", () => {
  const b = makeBookmark("HY USMLE Q #1401 \u2013 Immuno", "https://video.test/1");
  const m = (q: string, n = b) => matchNode(n, parseQuery(q), { path: [] });

  it("finds signs that are also operators, and typographic ones", () => {
    for (const q of ["HY USMLE Q #1401 \u2013 Immuno", "HY USMLE Q #1401 - Immuno", "immuno #1401", "Q #14", '"#1401 - immuno"', "usmle \u2014 immuno"]) expect([q, m(q)]).toEqual([q, true]);
    expect(m("HY USMLE Q #1402 \u2013 Immuno")).toBe(false);
    const c = makeBookmark("Don\u2019t panic: \u201cthe\u00a0guide\u201d note:well", "https://x.test");
    for (const q of ["don't panic", "don\u2019t", '"the guide"', "\u201cthe guide\u201d", "panic note:well"]) expect([q, m(q, c)]).toEqual([q, true]);
  });

  it("finds a title with a word that looks excluded", () => {
    const c = makeBookmark("Some Song -Live- \u2764 Session", "https://x.test");
    expect(m("Some Song -Live- \u2764 Session", c)).toBe(true);
    expect(m("song -live", c)).toBe(true); // as written in the title
    expect(m("session -live", c)).toBe(false);
    expect(m("-live", c)).toBe(false);
  });

  it("keeps filters strict on their own", () => {
    expect(m("#1401")).toBe(false);
    expect(m("immuno -#1401")).toBe(true);
    const tagged = makeBookmark("Other", "https://x.test");
    tagged.tags = ["1401"];
    expect(m("#1401", tagged)).toBe(true);
    expect(m("other #1401", tagged)).toBe(true);
  });

  it("marks the words found", () => {
    expect(highlight(b.title, highlightTerms(parseQuery("#1401 - immuno")))).toBe("HY USMLE Q <mark>#1401</mark> \u2013 <mark>Immuno</mark>");
  });
});

function sampleLib(): Library {
  const work = makeFolder("Work");
  const nested = makeFolder("Nested");
  const a = makeBookmark("Alpha", "https://a.test");
  a.tags = parseTags("one, two");
  a.favorite = true;
  a.addDate = 100;
  const b = makeBookmark("Beta", "https://www.a.test/");
  b.addDate = 300;
  const c = makeBookmark("Gamma", "https://c.test");
  c.broken = true;
  c.addDate = 200;
  nested.children.push(c);
  work.children.push(nested, a);
  const loose = makeBookmark("Loose", "https://loose.test");
  loose.addDate = 50;
  return { forest: [work, b, loose], trash: [{ node: makeBookmark("Old", "https://old.test"), parentId: null, deletedAt: 5 }] };
}

describe("views", () => {
  it("counts smart views", () => {
    const counts = smartCounts(sampleLib());
    expect(counts).toMatchObject({ all: 4, unsorted: 2, favorites: 1, untagged: 3, duplicates: 2, broken: 1, trash: 1 });
  });

  it("lists collection contents with and without nesting", () => {
    const lib = sampleLib();
    const work = lib.forest[0];
    const direct = computeItems(lib, { kind: "collection", id: work.id }, { terms: [], sort: "manual", includeNested: false });
    expect(direct.map((i) => i.node.title)).toEqual(["Alpha"]);
    const nested = computeItems(lib, { kind: "collection", id: work.id }, { terms: [], sort: "title", includeNested: true });
    expect(nested.map((i) => i.node.title)).toEqual(["Alpha", "Gamma"]);
    expect(nested[1].path.map((p) => p.title)).toEqual(["Work", "Nested"]);
  });

  it("sorts and filters", () => {
    const lib = sampleLib();
    const newest = computeItems(lib, { kind: "all" }, { terms: [], sort: "newest", includeNested: false });
    expect(newest.map((i) => i.node.title).slice(0, 3)).toEqual(["Beta", "Gamma", "Alpha"]);
    const tagged = computeItems(lib, { kind: "tag", tag: "two" }, { terms: [], sort: "manual", includeNested: false });
    expect(tagged.map((i) => i.node.title)).toEqual(["Alpha"]);
    const inWork = computeItems(lib, { kind: "all" }, { terms: parseQuery("in:nested"), sort: "manual", includeNested: false });
    expect(inWork.map((i) => i.node.title)).toEqual(["Gamma"]);
    const dupes = computeItems(lib, { kind: "all" }, { terms: parseQuery("is:duplicate"), sort: "manual", includeNested: false });
    expect(dupes.map((i) => i.node.title).sort()).toEqual(["Alpha", "Beta"]);
  });
});

describe("more operators and filters", () => {
  const at = (d: string) => Date.parse(d) / 1000;
  const a = makeBookmark("Rust book", "https://rust.test/guide");
  a.addDate = at("2024-05-17T10:00:00Z");
  a.lastModified = at("2024-08-01T10:00:00Z");
  a.tags = ["two words"];
  a.note = "chapter four";
  const b = makeBookmark("Cat video", "https://youtu.be/x");
  b.addDate = at("2023-01-02T10:00:00Z");
  b.favorite = true;
  const m = (n: typeof a, q: string) => matchNode(n, parseQuery(q), { path: [] });

  it("looks in one field only", () => {
    expect(m(a, "title:rust") && m(a, "link:guide") && m(a, 'note:"chapter four"')).toBe(true);
    expect(m(a, "title:guide") || m(a, "note:rust") || m(a, "-title:rust")).toBe(false);
  });

  it("understands days, months, years and comparisons", () => {
    for (const q of ["created:2024", "created:2024-05", "created:2024-05-17", "created:>2024-05-16", "created:<2024-05-18", "updated:2024-08", "lastUpdate:>2024-07"]) expect(m(a, q), q).toBe(true);
    for (const q of ["created:2023", "created:2024-06", "created:>2024-05-17", "created:<2024-05-17", "created:>2024", "created:soon"]) expect(m(a, q), q).toBe(false);
  });

  it("matches any term with match:or, and still excludes", () => {
    expect(m(a, "cat rust")).toBe(false);
    expect(m(a, "cat rust match:OR") && m(b, "cat rust match:OR")).toBe(true);
    expect(m(a, "cat rust match:or -type:link")).toBe(m(a, "-type:link"));
    expect(m(b, "zebra match:or") || m(b, "cat match:or -is:favorite")).toBe(false);
    expect(m(a, "match:or")).toBe(true);
  });

  it("accepts Raindrop's operators", () => {
    expect(m(b, "❤") && m(b, "notag:true") && m(a, '#"two words"')).toBe(true);
    expect(m(a, "❤") || m(a, "notag:true") || m(a, "file:true") || m(a, "cache.status:ready")).toBe(false);
  });

  it("offers what a view contains, and toggles it in the search", () => {
    const lib: Library = { forest: [a, b], trash: [] };
    const items = computeItems(lib, { kind: "all" }, { terms: [], sort: "manual", includeNested: false });
    const f = facetsOf(items, 'tag:"two words"', new Set());
    expect(f.types.map((x) => [x.token, x.count])).toEqual([["type:video", 1]]);
    expect(f.tags).toEqual([{ token: '#"two words"', label: "#two words", count: 1, active: true }]);
    expect(f.attributes.map((x) => x.token)).toEqual(["is:favorite", "is:noted", "is:untagged", "is:unvisited"]);
    expect(f.dates.map((x) => x.token)).toEqual(["created:2024-05", "created:2023-01", "created:2024", "created:2023"]);
    expect(toggleToken("rust", "type:video")).toBe("rust type:video");
    expect(toggleToken('rust tag:"two words"', '#"two words"')).toBe("rust");
    expect(hasToken("rust -is:favorite", "is:favorite")).toBe(false);
  });
});
