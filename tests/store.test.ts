import { beforeEach, describe, expect, it } from "vitest";
import {
  addBookmark,
  addFolder,
  addTagsTo,
  canUndo,
  deleteTag,
  emptyTrash,
  mergeDuplicates,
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
