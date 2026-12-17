import { describe, expect, it } from "vitest";
import { capture, emptyDoc, materialize, merge, parseDoc, sameLibrary, type SyncDoc } from "../src/sync-merge";
import { cloneLibrary, findById, makeBookmark, makeFolder, removeNode, walk, type Library } from "../src/model";
import { makeLibrary } from "./make-library";

const base = (): Library => {
  const a = makeFolder("A");
  const b = makeFolder("B");
  a.children = [makeBookmark("one", "https://one.test"), makeBookmark("two", "https://two.test"), makeBookmark("three", "https://three.test")];
  return { forest: [a, b], trash: [] };
};
const titles = (l: Library) => {
  const out: string[] = [];
  walk(l.forest, (n, p) => void out.push([...p.map((x) => x.title), n.title].join("/")));
  return out;
};
/** Two devices that already share `lib`. */
const pair = (lib: Library): [Library, Library, SyncDoc] => [cloneLibrary(lib), cloneLibrary(lib), capture(emptyDoc(), lib, 1000)];

describe("sync", () => {
  it("rebuilds exactly the library it recorded", () => {
    const lib = makeLibrary(400, 60);
    lib.searches = [{ id: "s1", name: "Rust", query: "#rust" }];
    lib.trash = [{ node: makeBookmark("gone", "https://gone.test"), parentId: null, deletedAt: 5 }];
    const doc = parseDoc(JSON.stringify(capture(emptyDoc(), lib)))!;
    expect(sameLibrary(materialize(doc), lib)).toBe(true);
    expect(capture(doc, materialize(doc))).toBe(doc); // nothing changed
  });

  it("keeps edits made to different parts on two devices", () => {
    const [a, b, doc] = pair(base());
    a.forest[0].children[0].note = "from A";
    b.forest[1].children.push(b.forest[0].children.shift()!); // move "one" to B
    b.forest[1].children[0].lastVisit = 99;
    const da = capture(doc, a, 2000);
    const db = capture(doc, b, 3000);
    const merged = materialize(merge(da, db));
    expect(sameLibrary(merged, materialize(merge(db, da)))).toBe(true);
    const one = merged.forest[1].children[0];
    expect([one.title, one.note, one.lastVisit]).toEqual(["one", "from A", 99]);
  });

  it("keeps a note, a tag and highlights added on different devices", () => {
    const lib = base();
    lib.forest[0].children[0].highlights = [{ id: "h1", text: "first", color: "yellow", created: 1 }];
    const [a, b, doc] = pair(lib);
    const [x, y] = [a.forest[0].children[0], b.forest[0].children[0]];
    x.note = "note";
    x.highlights!.push({ id: "h2", text: "from A", color: "blue", created: 2 });
    y.tags = ["b"];
    y.highlights = [{ id: "h3", text: "from B", color: "pink", created: 3 }]; // also deletes h1
    const merged = materialize(merge(capture(doc, a, 2000), capture(doc, b, 3000))).forest[0].children[0];
    expect([merged.note, merged.tags, merged.highlights!.map((h) => h.id)]).toEqual(["note", ["b"], ["h2", "h3"]]);
  });

  it("lets the later edit of the same part win, and a newer edit outlive a deletion", () => {
    const [a, b, doc] = pair(base());
    a.forest[0].children[0].title = "A title";
    b.forest[0].children[0].title = "B title";
    expect(titles(materialize(merge(capture(doc, a, 2000), capture(doc, b, 3000))))).toContain("A/B title");

    const [c, d, doc2] = pair(base());
    removeNode(c.forest, c.forest[0].children[0].id);
    d.forest[0].children[0].note = "still needed";
    expect(titles(materialize(merge(capture(doc2, c, 2000), capture(doc2, d, 3000))))).toContain("A/one");
    expect(titles(materialize(merge(capture(doc2, c, 4000), capture(doc2, d, 3000))))).not.toContain("A/one");
  });

  it("restores an item that was deleted for good and then undone", () => {
    const lib = base();
    const doc = capture(emptyDoc(), lib, 1000);
    const without = cloneLibrary(lib);
    removeNode(without.forest, lib.forest[0].children[1].id);
    const gone = capture(doc, without, 2000);
    expect(titles(materialize(gone))).not.toContain("A/two");
    expect(sameLibrary(materialize(capture(gone, lib, 3000)), lib)).toBe(true);
  });

  it("never loses items when folders are moved into each other or deleted", () => {
    const [a, b, doc] = pair(base());
    a.forest[1].children.push(a.forest.shift()!); // A into B
    b.forest[0].children.push(b.forest.pop()!); // B into A
    const m = materialize(merge(capture(doc, a, 2000), capture(doc, b, 3000)));
    expect(titles(m).filter((t) => /(one|two|three)$/.test(t))).toHaveLength(3);

    const [c, d, doc2] = pair(base());
    c.forest.shift(); // delete folder A with its contents
    d.forest[0].children.push(makeBookmark("new", "https://new.test"));
    expect(titles(materialize(merge(capture(doc2, c, 2000), capture(doc2, d, 3000)))).some((t) => t.endsWith("new"))).toBe(true);
  });

  it("keeps manual order and changes few records when reordering", () => {
    const lib = base();
    const doc = capture(emptyDoc(), lib, 1000);
    const kids = lib.forest[0].children;
    kids.unshift(kids.pop()!);
    const next = capture(doc, lib, 2000);
    expect(Object.keys(next.records).filter((id) => next.records[id] !== doc.records[id])).toHaveLength(1);
    expect(sameLibrary(materialize(next), lib)).toBe(true);
  });

  it("converges after many random edits on three devices", () => {
    let seed = 7;
    const rnd = (n: number) => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) % n;
    const start = capture(emptyDoc(), makeLibrary(40, 12), 1000);
    let docs = [start, start, start];
    for (let round = 0; round < 60; round++) {
      const i = rnd(3);
      const lib = materialize(docs[i]);
      const ids: string[] = [];
      walk(lib.forest, (n) => void ids.push(n.id));
      const n = findById(lib.forest, ids[rnd(ids.length)])!;
      if (rnd(3) === 0) n.node.title += "*";
      else if (rnd(6) === 0) removeNode(lib.forest, n.node.id);
      else {
        removeNode(lib.forest, n.node.id);
        lib.forest.splice(rnd(lib.forest.length + 1), 0, n.node);
      }
      docs[i] = capture(docs[i], lib, 2000 + rnd(500));
      if (rnd(4) === 0) docs[(i + 1) % 3] = merge(docs[(i + 1) % 3], docs[i]);
    }
    const [x, y, z] = docs;
    const all = materialize(merge(merge(x, y), z));
    expect(sameLibrary(all, materialize(merge(z, merge(y, x))))).toBe(true);
    expect(sameLibrary(all, materialize(merge(merge(x, y), merge(y, z))))).toBe(true);
  });

  it("rejects files that are not sync files", () => {
    expect(parseDoc("{")).toBeNull();
    expect(parseDoc('{"format":"leaflet-library"}')).toBeNull();
    expect(Object.keys(parseDoc('{"format":"leaflet-sync","version":1,"records":{"a":{"f":1}}}')!.records)).toHaveLength(0);
  });
});
