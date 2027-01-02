import { describe, expect, it } from "vitest";
import { dueLinks, isDead, looksOffline } from "../src/link-check";
import { makeBookmark } from "../src/model";

describe("broken links", () => {
  const gone = { status: 404, ok: false };
  const noSite = { status: 0, ok: false, reason: "address" };
  const slow = { status: 0, ok: false };
  const error = { status: 503, ok: false };
  const fine = { status: 200, ok: true };
  it("follow the chosen strictness", () => {
    const dead = (rules: "gone" | "normal" | "strict") => [gone, noSite, slow, error, fine].map((s) => isDead(s, rules));
    expect(dead("gone")).toEqual([true, false, false, false, false]);
    expect(dead("normal")).toEqual([true, true, false, false, false]);
    expect(dead("strict")).toEqual([true, true, true, true, false]);
  });
  it("are not guessed without a connection", () => {
    expect(looksOffline([noSite, slow])).toBe(true);
    expect(looksOffline([noSite, gone])).toBe(false);
    expect(looksOffline([])).toBe(false);
  });
  it("are checked again when due, the oldest first", () => {
    const now = 100 * 86_400;
    const at = (title: string, checkedAt?: number, url = `https://${title}.test/`) => ({ ...makeBookmark(title, url), checkedAt });
    const nodes = [at("new", now - 86_400), at("old", now - 40 * 86_400), at("never"), at("file", undefined, "file:///x.pdf")];
    expect(dueLinks(nodes, 30, now).map((n) => n.title)).toEqual(["never", "old"]);
    expect(dueLinks(nodes, 0, now)).toEqual([]);
  });
});
