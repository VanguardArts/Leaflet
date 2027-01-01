import { beforeEach, describe, expect, it } from "vitest";
import {
  addBookmark,
  addFolder,
  addTagsTo,
  canUndo,
  deleteTag,
  emptyTrash,
  applyLook,
  mergeDuplicates,
  mergeFolder,
  resetLook,
  setLook,
  sortAllFolders,
  trashEmptyFolders,
  moveInto,
  redo,
  renameTag,
  restoreFromTrash,
  state,
  trashNodes,
  undo,
  updateNode,
} from "../src/store";
import { findById, tagCounts } from "../src/model";

beforeEach(() => {
  state.lib = { forest: [], trash: [] };
  state.view = { kind: "all" };
  state.selection.clear();
  state.focusId = null;
  while (canUndo()) undo();
  state.lib = { forest: [], trash: [] };
});

describe("store mutations", () => {
  it("adds, edits, undoes and redoes", () => {
    const f = addFolder(null, "Work");
    const b = addBookmark(f.id, { url: "https://a.test", title: "A" });
    expect(findById(state.lib.forest, b.id)?.parentNode?.id).toBe(f.id);
    updateNode(b.id, { title: "Renamed" });
    expect(findById(state.lib.forest, b.id)!.node.title).toBe("Renamed");
    undo();
    expect(findById(state.lib.forest, b.id)!.node.title).toBe("A");
    redo();
    expect(findById(state.lib.forest, b.id)!.node.title).toBe("Renamed");
  });

  it("no-op edits create no undo step", () => {
    const b = addBookmark(null, { url: "https://a.test", title: "A" });
    const before = canUndo();
    expect(updateNode(b.id, { title: "A" })).toBe(false);
    expect(canUndo()).toBe(before);
  });

  it("trashes and restores to the original collection", () => {
    const f = addFolder(null, "Work");
    const b = addBookmark(f.id, { url: "https://a.test" });
    trashNodes([b.id]);
    expect(findById(state.lib.forest, b.id)).toBeNull();
    expect(state.lib.trash).toHaveLength(1);
    restoreFromTrash([b.id]);
    expect(findById(state.lib.forest, b.id)?.parentNode?.id).toBe(f.id);
    trashNodes([b.id]);
    emptyTrash();
    expect(state.lib.trash).toHaveLength(0);
    undo();
    expect(state.lib.trash).toHaveLength(1);
  });

  it("refuses to move a folder into its own descendant", () => {
    const outer = addFolder(null, "Outer");
    const inner = addFolder(outer.id, "Inner");
    expect(moveInto([outer.id], inner.id)).toBe(0);
    expect(moveInto([inner.id], null)).toBe(1);
    expect(state.lib.forest.map((n) => n.title)).toEqual(["Outer", "Inner"]);
  });

  it("manages tags", () => {
    const a = addBookmark(null, { url: "https://a.test", tags: ["js"] });
    const b = addBookmark(null, { url: "https://b.test", tags: ["javascript"] });
    expect(b.tags).toEqual(["javascript"]);
    addTagsTo([a.id, b.id], ["web"]);
    renameTag("js", "javascript");
    const tags = tagCounts(state.lib.forest);
    expect(tags.get("javascript")).toBe(2);
    expect(tags.has("js")).toBe(false);
    deleteTag("web");
    expect(tagCounts(state.lib.forest).has("web")).toBe(false);
  });

  it("merges duplicates, keeping the oldest and folding metadata in", () => {
    const old = addBookmark(null, { url: "https://www.dup.test/", tags: ["a"] });
    old.addDate = 1;
    const newer = addBookmark(null, { url: "http://dup.test", tags: ["b"], note: "hi", favorite: true });
    newer.addDate = 2;
    expect(mergeDuplicates()).toBe(1);
    const kept = findById(state.lib.forest, old.id)!.node;
    expect(kept.tags).toEqual(["a", "b"]);
    expect(kept.note).toBe("hi");
    expect(kept.favorite).toBe(true);
    expect(state.lib.trash[0].node.id).toBe(newer.id);
  });
});

describe("collection tools", () => {
  it("merges one collection into another, but never into itself", () => {
    const a = addFolder(null, "A");
    const inner = addFolder(a.id, "Inner");
    const b = addFolder(null, "B");
    addBookmark(a.id, { url: "https://a.test", title: "one" });
    state.view = { kind: "collection", id: a.id };
    expect(mergeFolder(a.id, inner.id)).toBe(false);
    expect(mergeFolder(a.id, a.id)).toBe(false);
    expect(mergeFolder(a.id, b.id)).toBe(true);
    expect(state.view).toEqual({ kind: "collection", id: b.id });
    expect(findById(state.lib.forest, a.id)).toBeNull();
    expect(findById(state.lib.forest, b.id)!.node.children.map((n) => n.title).sort()).toEqual(["Inner", "one"]);
    undo();
    expect(findById(state.lib.forest, a.id)!.node.children).toHaveLength(2);
  });

  it("removes only collections without bookmarks at any depth", () => {
    const full = addFolder(null, "Full");
    const deep = addFolder(full.id, "Deep");
    addBookmark(deep.id, { url: "https://a.test", title: "one" });
    addFolder(full.id, "Hollow");
    addFolder(addFolder(null, "Empty").id, "Also empty");
    expect(trashEmptyFolders()).toBe(3);
    expect(state.lib.forest.map((n) => n.title)).toEqual(["Full"]);
    expect(findById(state.lib.forest, full.id)!.node.children.map((n) => n.title)).toEqual(["Deep"]);
    expect(state.lib.trash).toHaveLength(2);
    expect(trashEmptyFolders()).toBe(0);
  });

  it("sorts collections at every level and leaves bookmarks in order", () => {
    const z = addFolder(null, "Z");
    addFolder(null, "a 10");
    addFolder(null, "a 2");
    addBookmark(z.id, { url: "https://b.test", title: "b" }, false);
    addBookmark(z.id, { url: "https://a.test", title: "a" }, false);
    const before = findById(state.lib.forest, z.id)!.node.children.map((n) => n.title);
    sortAllFolders();
    expect(state.lib.forest.map((n) => n.title)).toEqual(["a 2", "a 10", "Z"]);
    expect(findById(state.lib.forest, z.id)!.node.children.map((n) => n.title)).toEqual(before);
  });

  it("remembers a layout for each collection", () => {
    const f = addFolder(null, "Pictures");
    setLook({ layout: "list", sort: "manual" });
    state.view = { kind: "collection", id: f.id };
    setLook({ layout: "moodboard" });
    state.view = { kind: "all" };
    applyLook();
    expect(state.layout).toBe("list");
    setLook({ sort: "newest" });
    state.view = { kind: "collection", id: f.id };
    applyLook();
    expect([state.layout, state.sort]).toEqual(["moodboard", "newest"]);
    resetLook(state.view);
    expect(state.layout).toBe("list");
  });
});
