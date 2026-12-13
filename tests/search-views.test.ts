import { describe, expect, it } from "vitest";
import { parseQuery, matchNode } from "../src/search";
import { detectKind, domainOf, normalizeUrl, withScheme } from "../src/urls";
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
      { field: "tag", value: "web", negate: false },
      { field: "tag", value: "two words", negate: false },
      { field: "site", value: "x.com", negate: true },
      { field: "is", value: "fav", negate: false },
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
