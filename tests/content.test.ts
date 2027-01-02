import { beforeEach, describe, expect, it } from "vitest";
import { inlineImages, makeCopy, remoteImages, sanitize } from "../src/page-copy";
import { markText, unmark } from "../src/mark-text";
import { serializeSharePage } from "../src/share-page";
import { suggestFor } from "../src/suggest";
import { makeBookmark, makeFolder, snapshotLibrary, cloneLibrary, tagTotals, tagTree, type Library } from "../src/model";
import { parseCsv, parseJson, serializeCsv, serializeJson } from "../src/formats";
import { addBookmark, addHighlight, canUndo, deleteTag, getNode, removeHighlight, renameTag, saveSearch, state, undo, updateNode } from "../src/store";
import { computeItems } from "../src/views";
import { parseQuery } from "../src/search";
import { handleCall } from "../src/bridge";

const PAGE = `<html><head><title>T</title><script>evil()</script></head><body><nav>Menu</nav><article><h1>Bow care</h1>
${"<p>Rosin the bow lightly before playing and wipe the strings afterwards, every single time.</p>".repeat(8)}
<img src="/a.png" onerror="evil()"><img data-src="b.jpg"><a href="javascript:evil()">x</a><a href="/more">more</a><iframe src="https://x.test"></iframe></article></body></html>`;

describe("page copies", () => {
  it("keeps the article and drops anything active", () => {
    const c = makeCopy(PAGE, "https://site.test/dir/page", 1);
    expect(c.text).toContain("Rosin the bow");
    expect(c.text).not.toContain("evil");
    expect(c.html).not.toMatch(/script|onerror|iframe|javascript:/i);
    expect(c.html).toContain("https://site.test/a.png");
    expect(remoteImages(c.html)).toContain("https://site.test/dir/b.jpg");
    const inlined = inlineImages(c.html, { "https://site.test/a.png": "data:image/png;base64,AA", "https://site.test/dir/b.jpg": "javascript:x" });
    expect(inlined).toContain("data:image/png;base64,AA");
    expect(inlined).not.toContain("javascript:");
  });
  it("sanitizes hostile markup", () => {
    expect(sanitize(`<svg><script>x</script></svg><p style="position:fixed" onclick="x">ok</p><form><input></form>`)).toBe("<p>ok</p>");
  });
});

describe("marking text", () => {
  it("marks a passage that spans elements, and can undo it", () => {
    const root = document.createElement("div");
    root.innerHTML = "<p>Hello <b>big</b>\n world</p>";
    const before = root.innerHTML;
    const marks = markText(root, "lo big world", { "data-h": "1" });
    expect(marks.map((m) => m.textContent).join("|")).toBe("lo |big|\n world");
    unmark(root, "mark[data-h]");
    expect(root.innerHTML).toBe(before);
    expect(markText(root, "missing", {})).toHaveLength(0);
  });
});

describe("sharing", () => {
  const f = makeFolder("Stuff <b>");
  const b = makeBookmark(`"><script>alert(1)</script>`, "https://a.test/?a=1&b=2");
  b.note = "private note";
  f.children = [b, makeBookmark("bad", "javascript:alert(1)")];
  it("escapes everything, skips unsafe links and leaves notes out by default", () => {
    const html = serializeSharePage([f], { title: "My list" });
    expect(html).not.toContain("<script>alert");
    expect(html).not.toContain("javascript:alert");
    expect(html).not.toContain("private note");
    expect(serializeSharePage([f], { title: "x", notes: true })).toContain("private note");
  });
});

describe("suggestions", () => {
  it("learns tags and the collection from the same site", () => {
    const f = makeFolder("Code");
    for (let i = 0; i < 3; i++) f.children.push({ ...makeBookmark(`r${i}`, `https://github.com/${i}`), tags: ["code"] });
    const other = { ...makeBookmark("v", "https://v.test"), tags: ["music/violin"] };
    const s = suggestFor({ forest: [f, other], trash: [] }, "https://github.com/new", "A violin app");
    expect(s.folderId).toBe(f.id);
    expect(s.tags).toEqual(["music/violin", "code"]);
  });
});

describe("new library features", () => {
  beforeEach(() => {
    while (canUndo()) undo();
    state.lib = { forest: [], trash: [] };
    state.view = { kind: "all" };
  });
  it("saves highlights once, finds them, and undoes them", () => {
    const b = addBookmark(null, { url: "https://a.test", title: "A" });
    addHighlight(b.id, { text: "  some   passage ", note: "why" });
    addHighlight(b.id, { text: "some passage" });
    expect(getNode(b.id)!.highlights).toHaveLength(1);
    const find = (q: string) => computeItems(state.lib, { kind: "all" }, { terms: parseQuery(q), sort: "manual", includeNested: false }).length;
    expect([find("passage"), find("is:highlighted"), find("why"), find("other")]).toEqual([1, 1, 1, 0]);
    removeHighlight(b.id, getNode(b.id)!.highlights![0].id);
    expect(getNode(b.id)!.highlights).toBeUndefined();
    undo();
    expect(getNode(b.id)!.highlights).toHaveLength(1);
  });
  it("renames and deletes a tag together with its sub-tags", () => {
    const b = addBookmark(null, { url: "https://a.test", tags: ["dev", "dev/rust", "device"] });
    renameTag("dev", "code");
    expect(getNode(b.id)!.tags).toEqual(["code", "code/rust", "device"]);
    deleteTag("code");
    expect(getNode(b.id)!.tags).toEqual(["device"]);
  });
  it("round-trips the new fields through JSON and highlights through CSV", () => {
    const b = addBookmark(null, { url: "https://a.test", title: "A", remindAt: 123 });
    addHighlight(b.id, { text: "one, two", note: "n", color: "blue" });
    addHighlight(b.id, { text: "three" });
    saveSearch("Mine", "#x");
    const back = parseJson(serializeJson(state.lib))!;
    expect(back.forest[0]).toEqual(state.lib.forest[0]);
    expect(back.searches).toEqual(state.lib.searches);
    expect(parseCsv(serializeCsv(state.lib.forest))![0].highlights!.map((x) => [x.text, x.note])).toEqual([["one, two", "n"], ["three", undefined]]);
  });
  it("shares unchanged nodes between undo steps without ever leaking edits", () => {
    const a = addBookmark(null, { url: "https://a.test", title: "A" });
    const b = addBookmark(null, { url: "https://b.test", title: "B" });
    updateNode(a.id, { title: "A2" });
    undo();
    updateNode(b.id, { title: "B2" }); // edits a restored state
    undo();
    expect([getNode(a.id)!.title, getNode(b.id)!.title]).toEqual(["A", "B"]);
    const lib: Library = cloneLibrary(state.lib);
    const one = snapshotLibrary(lib);
    const two = snapshotLibrary(lib, one);
    expect(two.forest[0]).toBe(one.forest[0]);
    expect(two.forest[0]).not.toBe(lib.forest[0]);
  });
});

describe("tag tree", () => {
  it("nests sub-tags, counts each bookmark once and hides collapsed branches", () => {
    const a = { ...makeBookmark("a", "https://a.test"), tags: ["dev/rust", "dev/web/css"] };
    const b = { ...makeBookmark("b", "https://b.test"), tags: ["dev", "device"] };
    const totals = tagTotals([a, b]);
    expect(tagTree(totals).map((r) => [r.tag, r.count, r.depth, r.parent])).toEqual([
      ["dev", 2, 0, true],
      ["dev/rust", 1, 1, false],
      ["dev/web", 1, 1, true],
      ["dev/web/css", 1, 2, false],
      ["device", 1, 0, false],
    ]);
    expect(tagTree(totals, new Set(["dev"])).map((r) => r.tag)).toEqual(["dev", "device"]);
  });
});

describe("extension requests", () => {
  beforeEach(() => {
    state.lib = { forest: [], trash: [] };
  });
  it("saves, updates instead of duplicating, highlights and refuses bad input", async () => {
    const saved: any = await handleCall("save", { url: "https://a.test/x", title: "A", tags: ["One", "two"] });
    expect(saved.created).toBe(true);
    const again: any = await handleCall("save", { url: "https://www.a.test/x/", note: "n" });
    expect([again.created, again.bookmark.id, again.bookmark.note, again.bookmark.tags]).toEqual([false, saved.bookmark.id, "n", saved.bookmark.tags]);
    const hl: any = await handleCall("highlight", { url: "https://a.test/x", text: "t", color: "purple" });
    expect(hl.highlight.color).toBe("purple");
    for (const [m, p] of [["save", { url: "javascript:alert(1)" }], ["save", { url: "file:///etc/passwd" }], ["toString", {}], ["highlight", { url: "https://a.test/x", text: " " }], ["remove", { id: "nope" }]] as const) {
      expect(await handleCall(m, p)).toHaveProperty("error");
    }
  });
  it("collects tabs saved on one day in one collection and skips saved ones", async () => {
    const tabs = (n: number) => ({ collection: "Tabs", items: [{ url: "https://same.test" }, { url: `https://${n}.test` }, { url: "about:blank" }] });
    expect(await handleCall("saveMany", tabs(1))).toEqual({ saved: 2 });
    expect(await handleCall("saveMany", tabs(2))).toEqual({ saved: 1 });
    const tagged = { collection: "Tagged", tags: ["2026-01-31"], items: [{ url: "https://tagged.test/", title: "T" }] };
    expect(await handleCall("saveMany", tagged)).toEqual({ saved: 1 });
    expect(state.lib.forest.at(-1)!.children[0].tags).toEqual(["2026-01-31"]);
    expect(state.lib.forest.map((n) => [n.title, n.children.length])).toEqual([["Tabs", 3], ["Tagged", 1]]);
  });
});

describe("the transcript of a video", () => {
  it("is kept with the page, readable and searchable", () => {
    const copy = makeCopy(`<html><head><title>Talk</title></head><body><article>${"<p>A talk about owls, with plenty of text around it so that it counts as an article.</p>".repeat(8)}</article><div id="leaflet-transcript"><h2>Transcript</h2><p>Owls turn their heads <script>x()</script>far.</p></div></body></html>`, "https://v.test/", 1);
    expect(copy.html).toContain("<h2>Transcript</h2><p>Owls turn their heads far.</p>");
    expect(copy.text).toContain("Owls turn their heads far.");
  });
});
