import { describe, expect, it } from "vitest";
import { extractMeta } from "../src/backend";

describe("extractMeta", () => {
  it("prefers Open Graph data and resolves relative URLs", () => {
    const html = `<html><head>
      <title>Fallback title</title>
      <meta property="og:title" content="  OG   Title ">
      <meta name="description" content="Plain description">
      <meta property="og:image" content="/img/cover.png">
      <link rel="icon" href="/small.ico" sizes="16x16">
      <link rel="apple-touch-icon" href="/big.png" sizes="180x180">
    </head></html>`;
    expect(extractMeta(html, "https://site.test/articles/1")).toEqual({
      title: "OG Title",
      description: "Plain description",
      cover: "https://site.test/img/cover.png",
      icon: "https://site.test/big.png",
    });
  });

  it("falls back to <title> and /favicon.ico, and ignores javascript: URLs", () => {
    const meta = extractMeta(`<title>Only title</title><meta property="og:image" content="javascript:alert(1)">`, "https://x.test/a");
    expect(meta.title).toBe("Only title");
    expect(meta.cover).toBeUndefined();
    expect(meta.icon).toBe("https://x.test/favicon.ico");
  });
});
