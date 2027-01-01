import { describe, expect, it } from "vitest";
import { strToU8, zipSync } from "fflate";
import { CHAPTER_LINK, openEpub, resolvePath } from "../src/epub";
import { extractText } from "../src/file-text";

const page = (title: string, body: string) => `<?xml version="1.0"?><html xmlns="http://www.w3.org/1999/xhtml"><head><title${title ? `>${title}</title>` : "/>"}</head><body>${body}</body></html>`;
function book(extra: Record<string, string> = {}): Uint8Array {
  const files: Record<string, string> = {
    mimetype: "application/epub+zip",
    "META-INF/container.xml": `<container xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OPS/book.opf"/></rootfiles></container>`,
    "OPS/book.opf": `<package xmlns="http://www.idpf.org/2007/opf"><manifest>
      <item id="n" href="nav.xhtml" properties="nav" media-type="application/xhtml+xml"/>
      <item id="b" href="text/two%20b.xhtml" media-type="application/xhtml+xml"/><item id="a" href="text/one.xhtml" media-type="application/xhtml+xml"/><item id="c" href="text/three.xhtml" media-type="application/xhtml+xml"/>
      </manifest><spine><itemref idref="a"/><itemref idref="b"/><itemref idref="c"/></spine></package>`,
    "OPS/nav.xhtml": page("", `<nav><ol><li><a href="text/one.xhtml">The start</a></li><li><a href="text/two%20b.xhtml#x">The middle</a></li></ol></nav>`),
    "OPS/text/one.xhtml": page("", `<p>Hello <b>wor</b>ld&#160;one</p><a id="q"/><p>after</p><img src="../img/p.png"/><img src="https://tracker.test/x.png"/><script>alert(1)</script><p onclick="x()">safe</p>`),
    "OPS/text/two b.xhtml": page("Two", `<p>See <a href="three.xhtml#z">three</a> or <a href="https://ok.test/">this</a>&nbsp;or <a href="#here">here</a></p>`),
    "OPS/text/three.xhtml": page("Three", "<svg xmlns='http://www.w3.org/2000/svg' xmlns:xlink='http://www.w3.org/1999/xlink'><image xlink:href='../img/p.png'/></svg>"),
    "OPS/img/p.png": "png",
    ...extra,
  };
  return zipSync(Object.fromEntries(Object.entries(files).map(([k, v]) => [k, strToU8(v)])));
}

describe("EPUB books", () => {
  it("have chapters in reading order, with names from the contents", () => {
    expect(openEpub(book()).map((c) => c.title)).toEqual(["The start", "The middle", "The middle (2)"]);
  });
  it("show clean text with the book's own images only", () => {
    const html = openEpub(book())[0].html();
    expect(html).toContain("after");
    expect(html).toContain(`src="data:image/png;base64,${btoa("png")}"`);
    expect(html).not.toMatch(/tracker|script|onclick/);
    expect(openEpub(book())[2].html()).toContain("data:image/png");
  });
  it("link between chapters", () => {
    const html = openEpub(book())[1].html();
    expect(html).toContain(`href="${CHAPTER_LINK}3"`);
    expect(html).toContain('href="https://ok.test/"');
    expect(html).not.toContain("#here");
  });
  it("say why they can't be shown", () => {
    expect(() => openEpub(book({ "META-INF/encryption.xml": `<encryption><EncryptedData><CipherReference URI="OPS/text/one.xhtml"/></EncryptedData></encryption>` }))).toThrow("copy-protected");
    expect(() => openEpub(zipSync({ x: strToU8("y") }))).toThrow("not a complete EPUB");
  });
  it("are searchable past an empty title", async () => {
    expect(await extractText("b.epub", book())).toContain("Hello world one after");
  });
  it("resolve paths inside the book", () => {
    expect(resolvePath("a/b/c.html", "../d%20e.png#f")).toBe("a/d e.png");
    expect(resolvePath("a/b.html", "/x/../y.html")).toBe("y.html");
  });
});
