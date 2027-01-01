import { readdirSync, readFileSync } from "node:fs";
import ts from "typescript";
import { afterEach, describe, expect, it } from "vitest";
import { LANGUAGES, pickLanguage, setTexts, tr, trn } from "../src/i18n";

/** Every text in the source, and whether it is a plural. */
const source = new Map<string, boolean>();
const unreadable: string[] = [];
for (const f of readdirSync("src").filter((f) => f.endsWith(".ts") && f !== "i18n.ts")) {
  const visit = (n: ts.Node): void => {
    if (ts.isCallExpression(n) && /^trn?$/.test(n.expression.getText(file))) {
      const plural = n.expression.getText(file) === "trn";
      const text = n.arguments[plural ? 2 : 0];
      if (!ts.isStringLiteralLike(text) || !text.text) unreadable.push(`${f}: ${n.getText(file)}`);
      else if (source.has(text.text) && source.get(text.text) !== plural) unreadable.push(`${f}: "${text.text}" is used with and without a plural`);
      else source.set(text.text, plural);
    }
    ts.forEachChild(n, visit);
  };
  const file = ts.createSourceFile(f, readFileSync(`src/${f}`, "utf8"), ts.ScriptTarget.Latest, true);
  visit(file);
}
const marks = (s: string) => (s.match(/\{\d\}|<[^>]+>|&amp;/g) ?? []).filter((m) => m !== "&amp;").sort();

describe("languages", () => {
  it("have texts that can be looked up", () => {
    expect(unreadable).toEqual([]);
    expect(source.size).toBeGreaterThan(600);
  });

  for (const lang of Object.keys(LANGUAGES).filter((l) => l !== "en")) {
    it(`${lang} is complete and keeps placeholders and markup`, () => {
      const texts: Record<string, string> = JSON.parse(readFileSync(`src/locales/${lang}.json`, "utf8"));
      expect([...source.keys()].filter((k) => !texts[k])).toEqual([]);
      expect(Object.keys(texts).filter((k) => !source.has(k))).toEqual([]);
      for (const [english, own] of Object.entries(texts)) {
        const forms = source.get(english) ? own.split("|") : [own];
        if (source.get(english)) expect(forms.length, english).toBeGreaterThan(1);
        else expect(own, english).not.toContain("|");
        for (const f of forms) expect(marks(f), english).toEqual(marks(english));
      }
    });
  }
});

describe("looking up a text", () => {
  afterEach(() => setTexts("en", {}));

  it("falls back to English", () => {
    expect(tr("Move {0} to {1}", 3, "Work")).toBe("Move 3 to Work");
    expect(trn(1, "{0} item", "{0} items")).toBe("1 item");
    expect(trn(1200, "{0} item in {1}", "{0} items in {1}", "Work")).toMatch(/^1.?200 items in Work$/);
  });

  it("picks the right plural", () => {
    setTexts("fr", { "{0} items": "{0} élément|{0} éléments" });
    expect([0, 1, 2].map((n) => trn(n, "{0} item", "{0} items"))).toEqual(["0 élément", "1 élément", "2 éléments"]);
    setTexts("pl", { "{0} items": "{0} element|{0} elementy|{0} elementów|{0} elementu" });
    expect([1, 3, 5].map((n) => trn(n, "{0} item", "{0} items"))).toEqual(["1 element", "3 elementy", "5 elementów"]);
  });

  it("does not expand what it inserts", () => {
    expect(tr("Nothing matches “{0}” here.", "{1}")).toBe("Nothing matches “{1}” here.");
  });

  it("follows the languages of the system", () => {
    expect(pickLanguage(["nl-NL", "de-AT", "en"])).toBe("de");
    expect(pickLanguage(["nl"])).toBe("en");
  });
});
