import { beforeEach, describe, expect, it } from "vitest";
import { strToU8, zipSync } from "fflate";
import { extractText } from "../src/file-text";
import { forDisplay, makeExact, type Loader } from "../src/exact-copy";
import { serializeFeed } from "../src/feed";
import { handleCall } from "../src/bridge";
import { makeBookmark, makeFolder } from "../src/model";
import { state } from "../src/store";

/** A small but valid PDF with one line of text. */
function pdf(text: string): Uint8Array {
  const stream = `BT /F1 24 Tf 20 100 Td (${text}) Tj ET`;
  const objects = ["<</Type/Catalog/Pages 2 0 R>>", "<</Type/Pages/Kids[3 0 R]/Count 1>>", "<</Type/Page/Parent 2 0 R/MediaBox[0 0 400 200]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>", `<</Length ${stream.length}>>stream\n${stream}\nendstream`, "<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>"];
  let out = "%PDF-1.4\n";
  const at = objects.map((o, i) => {
    const pos = out.length;
    out += `${i + 1} 0 obj${o}endobj\n`;
    return pos;
  });
  const xref = out.length;
  out += `xref\n0 6\n0000000000 65535 f \n${at.map((p) => `${String(p).padStart(10, "0")} 00000 n \n`).join("")}trailer<</Size 6/Root 1 0 R>>\nstartxref\n${xref}\n%%EOF`;
  return strToU8(out, true);
}

describe("text of files", () => {
  it("reads e-books, documents and slides", async () => {
    const epub = zipSync({ "OPS/c2.xhtml": strToU8("<html><body><p>sec<b>ond</b></p></body></html>"), "OPS/c1.xhtml": strToU8("<html><body><h1>First</h1><script>no()</script></body></html>"), "a.css": strToU8("p{}") });
    expect(await extractText("Book.EPUB", epub)).toBe("First second");
    const docx = zipSync({ "word/document.xml": strToU8('<w:document><w:p><w:r><w:t>vio</w:t></w:r><w:r><w:t>lin &amp; bow</w:t></w:r></w:p><w:p><w:t>next</w:t></w:p></w:document>') });
    expect(await extractText("a.docx", docx)).toBe("violin & bow next");
    const pptx = zipSync({ "ppt/slides/slide10.xml": strToU8("<a:p>ten</a:p>"), "ppt/slides/slide2.xml": strToU8("<a:p>two</a:p>") });
    expect(await extractText("a.pptx", pptx)).toBe("two ten");
  });
  it("reads plain text and skips what has none", async () => {
    expect(await extractText("n.md", strToU8("# Hi\n\nthere"))).toBe("# Hi there");
    expect(await extractText("p.png", strToU8("binary"))).toBe("");
    await expect(extractText("bad.epub", strToU8("not a zip"))).rejects.toThrow();
  });
  it("has a valid PDF to test with in the real app", () => expect(pdf("x").length).toBeGreaterThan(300));
});

const loader = (styles: Record<string, string>, assets: Record<string, string>): Loader & { asked: string[] } => {
  const asked: string[] = [];
  return {
    asked,
    styles: async (urls) => Object.fromEntries(urls.filter((u) => styles[u] !== undefined).map((u) => [u, { finalUrl: u, text: styles[u] }])),
    assets: async (urls) => (asked.push(...urls), Object.fromEntries(urls.filter((u) => assets[u]).map((u) => [u, assets[u]]))),
  };
};

describe("exact copies", () => {
  const html = `<!doctype html><html lang="en" class="dark"><head><title>T</title><base href="/dir/"><link rel="stylesheet" href="/css/a.css"><link rel="stylesheet" href="gone.css"><style>@media (width<600px){p{color:red}}</style><meta http-equiv="refresh" content="0;url=//evil"></head>
    <body onload="evil()"><my-card class="c"><p style="background:url('bg.png')">Hello</p></my-card><img src="x.png" srcset="y.png 2x"><img src="missing.png"><a href="next">n</a><a href="javascript:evil()">j</a><script>evil()</script><iframe src="//evil"></iframe><form action="//evil"><input value="q"></form></body></html>`;
  it("puts styles, images and fonts inside and drops what is active", async () => {
    const l = loader(
      {
        "https://s.test/css/a.css": `@import "b.css" screen; @font-face{font-family:F;src:url(f.eot);src:url(f.woff2) format("woff2"),url(f.woff) format("woff")} body{background:url(../img/i.png)} i{background:url("data:image/svg+xml,<svg xmlns='x'></svg>")}`,
        "https://s.test/css/b.css": "h1{color:blue}",
      },
      { "https://s.test/img/i.png": "data:image/png;base64,AAA", "https://s.test/dir/x.png": "data:image/png;base64,BBB", "https://s.test/dir/bg.png": "data:image/png;base64,CCC", "https://s.test/css/f.woff2": "data:font/woff2;base64,DDD" },
    );
    const out = await makeExact(html, "https://s.test/page", l);
    expect(out).toMatch(/^<!doctype html><html[^>]*class="dark"/);
    for (const x of ["AAA", "BBB", "CCC", "DDD", "@media screen{h1{color:blue}", "my-card", "color:red"]) expect(out).toContain(x);
    expect(out).toContain('href="https://s.test/dir/next"');
    expect(out).not.toMatch(/<script|evil|<iframe|srcset|refresh|f\.woff\)|\.eot|<base/i);
    expect(l.asked).not.toContain("https://s.test/css/f.woff");
    // Nothing is left that a browser would load.
    expect(out).not.toMatch(/(src|poster)="https?:|url\("?https?:/);
    expect(out.indexOf("Content-Security-Policy")).toBeLessThan(out.indexOf("<style"));
  });
  it("can't be broken out of by a hostile style sheet", async () => {
    const out = await makeExact('<link rel="stylesheet" href="/a.css"><p>x</p>', "https://s.test/", loader({ "https://s.test/a.css": "a{}</style><script>evil()</script><img src=x onerror=evil()>" }, {}));
    const doc = new DOMParser().parseFromString(out, "text/html");
    expect(doc.querySelector("script, img, [onerror]")).toBeNull();
  });
  it("always shows a copy under its own policy", () => {
    const doc = new DOMParser().parseFromString(forDisplay("<!doctype html><html><head><title>x</title></head><body><p>hi</p></body></html>"), "text/html");
    expect(doc.head.firstElementChild!.getAttribute("content")).toContain("default-src 'none'");
    expect(doc.querySelector("p")!.textContent).toBe("hi");
  });
});

describe("feeds", () => {
  it("writes valid RSS, newest first, with notes only when asked", () => {
    const old = { ...makeBookmark("Old & <new>\u0001", "https://a.test/?a=1&b=2"), addDate: 1_700_000_000, note: "private", tags: ["x"] };
    const recent = { ...makeBookmark("Recent", "https://b.test/"), addDate: 1_800_000_000 };
    const f = makeFolder("F");
    f.children = [old, recent, makeBookmark("Script", "javascript:x")];
    const doc = new DOMParser().parseFromString(serializeFeed([f], { title: "My & feed" }), "application/xml");
    expect(doc.querySelector("parsererror")).toBeNull();
    expect([...doc.querySelectorAll("item > title")].map((t) => t.textContent)).toEqual(["Recent", "Old & <new>"]);
    expect(doc.documentElement.textContent).not.toContain("private");
    expect(serializeFeed([f], { title: "x", notes: true })).toContain("private");
  });
});

describe("assistant access", () => {
  let n = 0;
  const ask = (method: string, params?: unknown, readOnly = false): Promise<any> => handleCall("mcp", { readOnly, message: { jsonrpc: "2.0", id: ++n, method, params } });
  const tool = async (name: string, args: unknown, readOnly = false) => {
    const { result } = await ask("tools/call", { name, arguments: args }, readOnly);
    return { failed: !!result.isError, text: result.content[0].text as string, data: result.isError ? null : JSON.parse(result.content[0].text) };
  };
  beforeEach(() => {
    state.lib = { forest: [], trash: [] };
    state.settings.autoFetch = state.settings.autoArchive = false;
  });
  it("introduces itself", async () => {
    expect((await ask("initialize", { protocolVersion: "2025-06-18" })).result.protocolVersion).toBe("2025-06-18");
    expect((await ask("initialize", { protocolVersion: "1999" })).result.protocolVersion).toBe("2025-11-25");
    expect((await ask("nope")).error.code).toBe(-32601);
    expect(((await handleCall("mcp", { message: [] })) as any).error.code).toBe(-32600);
  });
  it("organises the library", async () => {
    const { data: c } = await tool("create_collection", { title: "Violin" });
    const { data: b } = await tool("save_bookmark", { url: "https://v.test/", title: "Bows", tags: ["gear"], folderId: c.id });
    expect(b.created).toBe(true);
    expect((await tool("search_bookmarks", { query: "tag:gear bows" })).data.results).toHaveLength(1);
    await tool("update_bookmark", { id: b.bookmark.id, note: "good" });
    const { data: got } = await tool("get_bookmark", { id: b.bookmark.id, text: true });
    expect(got.bookmark).toMatchObject({ note: "good", tags: ["gear"], folderId: c.id });
    expect((await tool("list_bookmarks", { folderId: c.id })).data.total).toBe(1);
    await tool("trash_bookmark", { id: b.bookmark.id });
    expect((await tool("list_bookmarks", {})).data.total).toBe(0);
    expect(state.lib.trash).toHaveLength(1);
  });
  it("edits tags, collections, highlights and many bookmarks at once", async () => {
    const save = async (url: string, tags: string[], folderId?: string) => (await tool("save_bookmark", { url, tags, folderId })).data.bookmark.id as string;
    const { data: a } = await tool("create_collection", { title: "A" });
    const { data: b } = await tool("create_collection", { title: "B" });
    const ids = [await save("https://1.test/", ["old", "old/sub"]), await save("https://2.test/", ["new"], a.id)];
    const get = async (id: string) => (await tool("get_bookmark", { id })).data.bookmark;

    await tool("rename_tag", { tag: "old", to: "New" });
    expect((await get(ids[0])).tags).toEqual(["new", "new/sub"]);
    await tool("delete_tag", { tag: "new" });
    expect((await get(ids[0])).tags).toEqual([]);
    expect((await tool("delete_tag", { tag: "new" })).failed).toBe(true);

    await tool("update_bookmarks", { ids, addTags: ["x", "y"], removeTags: ["y"], folderId: b.id, favorite: true });
    for (const id of ids) expect(await get(id)).toMatchObject({ tags: ["x"], folderId: b.id, favorite: true });
    await tool("update_bookmarks", { ids: [ids[0]], folderId: "" });
    expect((await get(ids[0])).folderId).toBeNull();
    expect((await get(ids[0])).tags).toEqual(["x"]);
    expect((await tool("update_bookmarks", { ids: [ids[0], "nope"], addTags: ["z"] })).failed).toBe(true);
    expect((await get(ids[0])).tags).toEqual(["x"]);

    await tool("update_collection", { id: b.id, title: "B2", parentId: a.id });
    expect((await tool("update_collection", { id: a.id, parentId: b.id })).failed).toBe(true);
    expect((await tool("list_collections", {})).data.collections.map((c: any) => c.label)).toEqual(["A", "A / B2"]);
    expect((await tool("merge_collections", { id: a.id, intoId: b.id })).failed).toBe(true);
    await tool("merge_collections", { id: b.id, intoId: a.id });
    expect((await get(ids[1])).folderId).toBe(a.id);

    const { data: h } = await tool("add_highlight", { id: ids[1], text: "a passage", color: "blue" });
    await tool("update_highlight", { id: ids[1], highlightId: h.highlight.id, note: "why" });
    expect((await get(ids[1])).highlights[0]).toMatchObject({ text: "a passage", color: "blue", note: "why" });
    expect((await tool("remove_highlight", { id: ids[1], highlightId: "nope" })).failed).toBe(true);
    await tool("remove_highlight", { id: ids[1], highlightId: h.highlight.id });
    expect((await get(ids[1])).highlights).toEqual([]);

    expect((await tool("trash_collection", { id: a.id })).data.removedBookmarks).toBe(1);
    expect((await tool("list_bookmarks", {})).data.total).toBe(1);
  });
  it("sets reminders in local time", async () => {
    const { data } = await tool("save_bookmark", { url: "https://r.test/", remindAt: "2030-01-31T09:00" });
    expect(data.bookmark.remindAt).toBe(new Date(2030, 0, 31, 9).getTime() / 1000);
    expect((await tool("update_bookmark", { id: data.bookmark.id, remindAt: "2030-02-01" })).data.bookmark.remindAt).toBe(new Date(2030, 1, 1, 9).getTime() / 1000);
    expect((await tool("update_bookmark", { id: data.bookmark.id, remindAt: "soon" })).failed).toBe(true);
    expect((await tool("update_bookmark", { id: data.bookmark.id, remindAt: "" })).data.bookmark.remindAt).toBeNull();
  });
  it("reports mistakes instead of guessing", async () => {
    expect((await tool("save_bookmark", { url: "https://v.test/", folderId: "nope" })).failed).toBe(true);
    expect((await tool("save_bookmark", { url: "file:///etc/passwd" })).failed).toBe(true);
    expect((await tool("update_bookmark", { url: "https://x.test/" })).failed).toBe(true);
    expect((await ask("tools/call", { name: "pair" })).error.code).toBe(-32602);
  });
  it("lets a read-only token change nothing", async () => {
    const names = (await ask("tools/list", {}, true)).result.tools.map((t: any) => t.name);
    expect(names).toEqual(["search_bookmarks", "list_bookmarks", "list_collections", "get_bookmark"]);
    expect((await tool("save_bookmark", { url: "https://v.test/" }, true)).failed).toBe(true);
    expect(state.lib.forest).toHaveLength(0);
  });
});
