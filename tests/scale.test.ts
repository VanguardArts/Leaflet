import { describe, expect, it } from "vitest";
import { makeLibrary } from "./make-library";
import { snapshotLibrary, tagCounts } from "../src/model";
import { parseQuery } from "../src/search";
import { capture, emptyDoc } from "../src/sync-merge";
import { computeItems, smartCounts } from "../src/views";

// Limits are about ten times what a normal computer needs, so that they catch
// work that grows out of hand, not a busy test machine.
describe("a library of 55,000 bookmarks", () => {
  const lib = makeLibrary(55_000, 5_000);
  const took = (job: () => unknown) => {
    job(); // warm the URL caches
    const start = performance.now();
    job();
    return performance.now() - start;
  };
  const opts = { sort: "manual", includeNested: false } as const;
  it("counts, searches, sorts and records quickly", () => {
    expect(took(() => smartCounts(lib))).toBeLessThan(250);
    expect(took(() => tagCounts(lib.forest))).toBeLessThan(250);
    expect(took(() => snapshotLibrary(lib))).toBeLessThan(400);
    expect(took(() => computeItems(lib, { kind: "all" }, { ...opts, terms: parseQuery("rust site:site1.test") }))).toBeLessThan(400);
    expect(took(() => computeItems(lib, { kind: "all" }, { ...opts, terms: [], sort: "title" }))).toBeLessThan(600);
    const doc = capture(emptyDoc(), lib);
    expect(took(() => capture(doc, lib))).toBeLessThan(6000);
  }, 60_000);
});
