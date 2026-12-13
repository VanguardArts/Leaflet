import { describe, expect, it } from "vitest";
import { parseNetscape, serializeNetscape } from "../src/parser";
import { importAny, parseCsv, parseCsvRows, parseJson, parseUrlList, serializeCsv, serializeJson, serializeMarkdown } from "../src/formats";
import { allBookmarks, makeBookmark, makeFolder, type Node } from "../src/model";

const RAINDROP_HTML = `<!DOCTYPE NETSCAPE-Bookmark-file-1>
<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">
<TITLE>Raindrop.io Bookmarks</TITLE>
<H1>Raindrop.io Bookmarks</H1>
<DL><p>
<DT><H3 ADD_DATE="1600000000" LAST_MODIFIED="1600000001">Reading</H3>
<DL><p>
<DT><A HREF="https://example.com/a" ADD_DATE="1600000002" LAST_MODIFIED="1600000003" TAGS="rust,async" DATA-COVER="https://example.com/a.png" DATA-IMPORTANT="true">Article A</A>
<DD>My note about A
<DT><A HREF="https://example.com/b" ADD_DATE="1600000004">Article B</A>
</DL><p>
<DT><A HREF="https://loose.example" ADD_DATE="1600000005">Loose</A>
</DL><p>`;

function strip(nodes: Node[]): unknown {
  return nodes.map((n) => {
    const { id, children, ...rest } = n;
    void id;
    return { ...rest, children: strip(children) };
  });
}

describe("Netscape HTML", () => {
  it("parses Raindrop-style extensions (tags, notes, cover, favorite)", () => {
    const forest = parseNetscape(RAINDROP_HTML);
    expect(forest).toHaveLength(2);
    const folder = forest[0];
    expect(folder.type).toBe("folder");
    expect(folder.title).toBe("Reading");
    const [a, b] = folder.children;
    expect(a.title).toBe("Article A");
    expect(a.tags).toEqual(["rust", "async"]);
    expect(a.note).toBe("My note about A");
    expect(a.cover).toBe("https://example.com/a.png");
    expect(a.favorite).toBe(true);
    expect(a.lastModified).toBe(1600000003);
    expect(b.note).toBeUndefined();
    expect(forest[1].url).toBe("https://loose.example");
  });

  it("round-trips losslessly through serialize → parse", () => {
    const forest = parseNetscape(RAINDROP_HTML);
    forest[0].note = "Folder description";
    forest[0].color = "#ff6f91";
    forest[0].children[1].excerpt = 'Has "quotes" & <brackets>';
    forest[0].children[1].broken = true;
    const again = parseNetscape(serializeNetscape(forest));
    expect(strip(again)).toEqual(strip(forest));
  });

  it("normalizes millisecond timestamps", () => {
    const html = `<DL><p><DT><A HREF="https://x.test" ADD_DATE="1600000000000">X</A></DL>`;
    expect(parseNetscape(html)[0].addDate).toBe(1600000000);
  });
});

describe("JSON", () => {
  it("round-trips a library including trash", () => {
    const f = makeFolder("F");
    const b = makeBookmark("B", "https://b.test");
    b.tags = ["x"];
    b.favorite = true;
    f.children.push(b);
    const trashed = makeBookmark("T", "https://t.test");
    const lib = { forest: [f], trash: [{ node: trashed, parentId: f.id, deletedAt: 123 }] };
    const back = parseJson(serializeJson(lib))!;
    expect(back.forest[0].children[0].tags).toEqual(["x"]);
    expect(back.forest[0].children[0].favorite).toBe(true);
    expect(back.trash[0].parentId).toBe(f.id);
    expect(back.trash[0].node.url).toBe("https://t.test");
  });

  it("imports Pinboard JSON", () => {
    const lib = parseJson(JSON.stringify([{ href: "https://p.test", description: "P", extended: "note", tags: "a b", time: "2020-01-01T00:00:00Z" }]))!;
    expect(lib.forest[0].title).toBe("P");
    expect(lib.forest[0].tags).toEqual(["a", "b"]);
    expect(lib.forest[0].note).toBe("note");
    expect(lib.forest[0].addDate).toBe(1577836800);
  });
});

describe("CSV", () => {
  it("parses quoted cells with commas, quotes and newlines", () => {
    expect(parseCsvRows('a,"b,c","d ""e""","f\ng"\r\n1,2,3,4')).toEqual([
      ["a", "b,c", 'd "e"', "f\ng"],
      ["1", "2", "3", "4"],
    ]);
  });

  it("round-trips bookmarks with folders and tags", () => {
    const f = makeFolder("Work");
    const sub = makeFolder("Docs");
    const b = makeBookmark('Title, with "comma"', "https://w.test");
    b.tags = ["one", "two"];
    b.note = "multi\nline";
    b.favorite = true;
    sub.children.push(b);
    f.children.push(sub);
    const forest = parseCsv(serializeCsv([f]))!;
    expect(forest[0].title).toBe("Work");
    expect(forest[0].children[0].title).toBe("Docs");
    const back = forest[0].children[0].children[0];
    expect(back.title).toBe('Title, with "comma"');
    expect(back.tags).toEqual(["one", "two"]);
    expect(back.note).toBe("multi\nline");
    expect(back.favorite).toBe(true);
  });

  it("accepts generic CSV headers", () => {
    const forest = parseCsv("Name,Link,Labels\nHello,https://h.test,foo bar\n")!;
    expect(forest[0].title).toBe("Hello");
    expect(forest[0].tags).toEqual(["foo", "bar"]);
  });
});

describe("other formats", () => {
  it("extracts URLs from text", () => {
    const nodes = parseUrlList("see https://a.test/x, and (https://b.test). Dup: https://a.test/x");
    expect(nodes.map((n) => n.url)).toEqual(["https://a.test/x", "https://b.test"]);
  });

  it("sniffs formats", () => {
    expect(importAny(RAINDROP_HTML)!.format).toBe("HTML");
    expect(importAny("url,title\nhttps://c.test,C", "x.csv")!.format).toBe("CSV");
    expect(importAny("https://u.test")!.format).toBe("URL list");
    expect(importAny("nothing here")).toBeNull();
  });

  it("writes markdown with nested headings", () => {
    const forest = parseNetscape(RAINDROP_HTML);
    const md = serializeMarkdown(forest);
    expect(md).toContain("## Reading");
    expect(md).toContain("- [Article A](https://example.com/a) ★ #rust #async");
    expect(md).toContain("  > My note about A");
    expect(md).toContain("- [Loose](https://loose.example)");
    expect(allBookmarks(forest)).toHaveLength(3);
  });
});
