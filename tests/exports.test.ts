import { describe, expect, it } from "vitest";
import { filesIn, parseCsvRows, serializeHighlightsCsv } from "../src/formats";
import { makeBookmark, makeFolder } from "../src/model";
import { matchNode, parseQuery } from "../src/search";
import { serializeSharePage } from "../src/share-page";

const file = (name: string) => ({ ...makeBookmark(name, `file:///${name}`), file: name });

describe("exports", () => {
  it("write one row for each highlight", () => {
    const b = { ...makeBookmark('A "b"', "https://a.test/"), highlights: [{ id: "1", text: "x, y", color: "blue" as const, created: 0, note: "n" }, { id: "2", text: "z", color: "pink" as const, created: 0, page: 3 }] };
    const rows = parseCsvRows(serializeHighlightsCsv([b, makeBookmark("none", "https://b.test/")])).filter((r) => r.length > 1);
    expect(rows).toHaveLength(3);
    expect(rows[1].slice(0, 6)).toEqual(['A "b"', "https://a.test/", "x, y", "n", "blue", ""]);
    expect(rows[2][5]).toBe("3");
  });
  it("name stored files after their collections, safely", () => {
    const up = makeFolder("../up");
    up.children = [file("a.pdf"), file("A.pdf")];
    const empty = makeFolder("..");
    empty.children = [file("b.tar.gz")];
    const names = filesIn([up, empty, makeBookmark("web", "https://a.test/")]).map((f) => f.name);
    expect(names).toEqual(["up/a.pdf", "up/A (2).pdf", "_/b.tar.gz"]);
  });
  it("leave out what a shared page should not show", () => {
    const b = { ...makeBookmark("T", "https://a.test/"), cover: "https://a.test/c.png", excerpt: "about", tags: ["secret"] };
    const all = serializeSharePage([b], { title: "P" });
    for (const s of ["c.png", "about", "#secret", "prefers-color-scheme"]) expect(all).toContain(s);
    const less = serializeSharePage([b], { title: "P", hide: ["covers", "descriptions", "tags"], theme: "dark" });
    for (const s of ["c.png", "about", "#secret", "prefers-color-scheme"]) expect(less).not.toContain(s);
  });
  it("search titles and descriptions with info:", () => {
    const b = { ...makeBookmark("Bows", "https://a.test/"), excerpt: "About rosin", note: "private" };
    const hit = (q: string) => matchNode(b, parseQuery(q), { path: [] });
    expect([hit("info:bows"), hit("info:rosin"), hit("info:private")]).toEqual([true, true, false]);
  });
});
