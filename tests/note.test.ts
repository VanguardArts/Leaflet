import { describe, expect, it } from "vitest";
import { plainNote, renderNote } from "../src/note";

const html = (note: string) => {
  const box = document.createElement("div");
  box.append(renderNote(note));
  return box.innerHTML.replace(/ rel="noopener noreferrer"/g, "");
};

describe("formatted notes", () => {
  it("shows paragraphs, and line breaks as typed", () => {
    expect(html("one\ntwo\n\nthree")).toBe("<p>one<br>two</p><p>three</p>");
    expect(html("a\r\nb")).toBe("<p>a<br>b</p>");
  });
  it("shows headings, lists, quotes, rules and code blocks", () => {
    expect(html("# Top\n- a\n- b\n1. c\n2. d\n> q\n---\n```\n*x*\n```")).toBe("<h3>Top</h3><ul><li>a</li><li>b</li></ul><ol><li>c</li><li>d</li></ol><blockquote>q</blockquote><hr><pre><code>*x*</code></pre>");
  });
  it("shows bold, italic, struck and code text", () => {
    expect(html("**b** *i* _j_ ~~s~~ `c*d*` **b *i* b**")).toBe("<p><strong>b</strong> <em>i</em> <em>j</em> <s>s</s> <code>c*d*</code> <strong>b <em>i</em> b</strong></p>");
  });
  it("leaves ordinary text alone", () => {
    for (const s of ["snake_case_name", "2*3*4", "a * b * c", "5 > 3", "#tag", "1.5 kg", "**", "a_b and c_d"]) expect(new DOMParser().parseFromString(html(s), "text/html").body.textContent).toBe(s);
    expect(html("snake_case_name 2*3*4")).not.toContain("<em>");
  });
  it("links addresses without the punctuation after them", () => {
    expect(html("See https://a.test/x_y_z.")).toBe('<p>See <a href="https://a.test/x_y_z">https://a.test/x_y_z</a>.</p>');
    expect(html("(https://a.test/b)")).toBe('<p>(<a href="https://a.test/b">https://a.test/b</a>)</p>');
    expect(html("[A *b*](https://a.test/w_(x))")).toBe('<p><a href="https://a.test/w_(x)">A *b*</a></p>');
  });
  it("become one plain line in lists", () => {
    expect(plainNote("# Plan\n- **one** step\n- two\n\n> q")).toBe("Plan one step two q");
    expect(plainNote("nothing special")).toBe("nothing special");
    expect(plainNote("well-known_name")).toBe("well-known_name");
  });
  it("never runs or loads anything", () => {
    expect(html('<img src=x onerror="alert(1)">')).toBe('<p>&lt;img src=x onerror="alert(1)"&gt;</p>');
    expect(html("[x](javascript:alert(1)) ![i](https://a.test/i.png)")).not.toMatch(/<img|href="javascript/);
  });
  it("stays fast on long and odd notes", () => {
    const start = performance.now();
    for (const s of ["*".repeat(20_000), "_a ".repeat(7000), "[".repeat(20_000), "**a ".repeat(5000), "`".repeat(20_000)]) html(s);
    expect(performance.now() - start).toBeLessThan(4000);
  });
});
