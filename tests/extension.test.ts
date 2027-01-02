import { readdirSync, readFileSync } from "node:fs";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { textOf } from "../extension/src/i18n";

const dir = "extension/src";
/** Shown by the browser itself, from the manifest; see build.mjs. */
const SHOWN = ["Save pages, links and highlights to Leaflet, the free bookmark manager on your own computer.", "Save to Leaflet", "Save this page", "Highlight the selected text", "Open the side panel"];
/** Answers from the app that someone using the extension can run into. */
const FROM_APP = ["That bookmark is no longer in Leaflet"];

const texts = new Set([...SHOWN, ...FROM_APP, "yellow", "green", "blue", "pink", "purple"]);
for (const f of readdirSync(dir)) {
  const file = ts.createSourceFile(f, readFileSync(`${dir}/${f}`, "utf8"), ts.ScriptTarget.Latest, true);
  const visit = (n: ts.Node): void => {
    const first = (ts.isCallExpression(n) && n.expression.getText(file) === "t") || (ts.isNewExpression(n) && /^(Error|Offline|NotConnected)$/.test(n.expression.getText(file))) ? n.arguments?.[0] : undefined;
    if (first && ts.isStringLiteralLike(first)) texts.add(first.text);
    ts.forEachChild(n, visit);
  };
  visit(file);
}
for (const f of ["popup", "options"]) {
  const page = new DOMParser().parseFromString(readFileSync(`extension/static/${f}.html`, "utf8"), "text/html");
  for (const e of page.querySelectorAll("body *:not(script)")) {
    for (const a of ["placeholder", "aria-label", "title"]) if (e.getAttribute(a)) texts.add(e.getAttribute(a)!);
    const text = textOf(e);
    if (text && !["Leaflet", "Alt", "Shift", "leaf"].includes(text)) texts.add(text);
  }
}

describe("extension languages", () => {
  for (const f of readdirSync("extension/locales")) {
    it(`${f} is complete and keeps placeholders`, () => {
      const own: Record<string, string> = JSON.parse(readFileSync(`extension/locales/${f}`, "utf8"));
      expect([...texts].filter((k) => !own[k])).toEqual([]);
      expect(Object.keys(own).filter((k) => !texts.has(k))).toEqual([]);
      for (const [english, text] of Object.entries(own)) expect(text.match(/\{\d\}/g)?.sort(), english).toEqual(english.match(/\{\d\}/g)?.sort());
    });
  }
});
