// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { exportAs, importAny } from "../src/formats";
import { allBookmarks, makeBookmark } from "../src/model";

const read = (data: unknown, name = "x.json") => importAny(typeof data === "string" ? data : JSON.stringify(data), name)!;

describe("imports from other apps", () => {
  it("reads Firefox backups, with folders, tags and dates", () => {
    const { forest } = read({
      type: "text/x-moz-place-container", title: "", children: [
        { type: "text/x-moz-place-container", title: "menu", children: [
          { type: "text/x-moz-place", title: "A", uri: "https://a.test/", dateAdded: 1700000000000000, tags: "two words,x" },
          { type: "text/x-moz-place-separator", title: "" },
          { type: "text/x-moz-place", title: "Recent", uri: "place:sort=8" },
        ] },
        { type: "text/x-moz-place-container", title: "empty", children: [] },
      ],
    });
    expect(forest.map((n) => n.title)).toEqual(["menu"]);
    expect(forest[0].children).toHaveLength(1);
    expect(forest[0].children[0]).toMatchObject({ url: "https://a.test/", addDate: 1700000000, tags: ["two words", "x"] });
  });

  it("reads Chromium's bookmark file", () => {
    const { forest } = read({ checksum: "x", roots: { bookmark_bar: { type: "folder", name: "Bookmarks bar", children: [{ type: "url", name: "A", url: "https://a.test/", date_added: "13344473600000000" }] }, other: { type: "folder", name: "Other", children: [] } } });
    expect(forest).toHaveLength(1);
    expect(forest[0].children[0]).toMatchObject({ title: "A", addDate: 1700000000 });
  });

  it("reads Toby lists", () => {
    const { forest } = read({ version: 3, lists: [{ title: "Work", labels: ["job"], cards: [{ title: "A", url: "https://a.test/", customTitle: "Mine", customDescription: "why" }] }] });
    expect(forest[0].title).toBe("Work");
    expect(forest[0].children[0]).toMatchObject({ title: "Mine", note: "why", tags: ["job"] });
  });

  it("reads any list of links, such as Omnivore's", () => {
    const { forest } = read([{ title: "A", url: "https://a.test/", description: "about", labels: [{ name: "two words" }], savedAt: "2023-11-14T22:13:20Z", thumbnail: "https://a.test/t.png", isStarred: true }, { title: "no link" }, { url: "javascript:alert(1)" }]);
    expect(forest).toHaveLength(1);
    expect(forest[0]).toMatchObject({ excerpt: "about", tags: ["two words"], addDate: 1700000000, cover: "https://a.test/t.png", favorite: true });
    expect(read({ info: [1], links: [{ url: "https://b.test/" }] }).forest[0].url).toBe("https://b.test/");
  });

  it("reads web clips from Evernote", () => {
    const { forest, format } = read(
      `<?xml version="1.0" encoding="UTF-8"?><!DOCTYPE en-export SYSTEM "http://xml.evernote.com/pub/evernote-export4.dtd"><en-export><note><title>A &amp; B</title><created>20231114T221320Z</created><tag>x</tag><note-attributes><source-url>https://a.test/?p=1&amp;q=2</source-url></note-attributes><content><![CDATA[<?xml version="1.0"?><en-note><div>Hello  <b>there</b></div></en-note>]]></content></note><note><title>Shopping</title><content>milk</content></note></en-export>`,
      "notes.enex",
    );
    expect(format).toBe("Evernote");
    expect(forest).toHaveLength(1);
    expect(forest[0]).toMatchObject({ title: "A & B", url: "https://a.test/?p=1&q=2", addDate: 1700000000, tags: ["x"] });
    expect(forest[0].excerpt).toContain("Hello there");
  });

  it("reads the CSV columns of Instapaper, Readwise Reader and Diigo", () => {
    const insta = read('URL,Title,Selection,Folder,Timestamp,Tags\nhttps://a.test,A,picked,Unread,1700000000,"[""two words"",""x""]"\n', "i.csv").forest[0];
    expect(insta.title).toBe("Unread");
    expect(insta.children[0]).toMatchObject({ excerpt: "picked", addDate: 1700000000, tags: ["two words", "x"] });
    const reader = read(`Title,URL,ID,Document tags,Saved date,Reading progress,Location,Seen\nA,https://a.test,1,"['one', 'two']",2023-11-14 22:13:20+00:00,0,later,True\n`, "r.csv").forest[0];
    expect(reader).toMatchObject({ title: "A", tags: ["one", "two"], addDate: 1700000000 });
    const diigo = read("title,url,tags,description,comments,annotations,created_at\nA,https://a.test,x y,about,mine,,2023-11-14 22:13:20 UTC\n", "d.csv").forest[0];
    expect(diigo).toMatchObject({ title: "A", excerpt: "about", note: "mine", tags: ["x", "y"], addDate: 1700000000 });
  });
});

describe("exports", () => {
  const a = makeBookmark("A [1]", "https://a.test/(x)");
  a.highlights = [{ id: "h", text: "one\ntwo", color: "yellow", created: 1, note: "mine" }];
  const lib = { forest: [a, makeBookmark("B", "https://b.test/")], trash: [] };
  it("writes links and highlights on their own", () => {
    expect(exportAs("txt", lib)).toBe("https://a.test/(x)\nhttps://b.test/\n");
    const md = exportAs("highlights", lib);
    expect(md).toContain("## [A \\[1\\]](https://a.test/(x%29)");
    expect(md).toContain("> one\n> two\n\nmine");
    expect(md).not.toContain("b.test");
    expect(allBookmarks(lib.forest)).toHaveLength(2);
  });
});
