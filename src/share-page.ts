// Leaflet — export a collection as one self-contained web page that can be
// sent to anyone or uploaded to any web host. It loads nothing but the covers.

import type { Node } from "./model";
import { deepCount } from "./views";
import { domainOf, isWebUrl } from "./urls";
import { esc } from "./ui";

export interface ShareOptions {
  title: string;
  /** Include notes and highlights. Off by default: they are often private. */
  notes?: boolean;
  /** What to leave out. */
  hide?: ("covers" | "descriptions" | "tags")[];
  /** As the visitor's system has it, unless chosen. */
  theme?: "auto" | "light" | "dark";
}

const LIGHT = ":root{--bg:#fbfcfa;--card:#fff;--text:#1d2023;--dim:#646b64;--line:#dfe6da;--accent:#2f8617}";
const DARK = ":root{--bg:#121612;--card:#1a201a;--text:#e7e9ec;--dim:#9aa39a;--line:#2a332a;--accent:#8ee06b}";

export function serializeSharePage(nodes: Node[], opts: ShareOptions): string {
  const shows = (x: "covers" | "descriptions" | "tags") => !opts.hide?.includes(x);
  const theme = opts.theme ?? "auto";
  const item = (b: Node): string => {
    const cover = shows("covers") && b.cover && isWebUrl(b.cover) ? `<img src="${esc(b.cover)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : "";
    const tags = (shows("tags") ? b.tags ?? [] : []).map((t) => `<span class="tag">#${esc(t)}</span>`).join(" ");
    const quotes = opts.notes ? (b.highlights ?? []).map((x) => `<blockquote>${esc(x.text)}</blockquote>`).join("") : "";
    const note = opts.notes && b.note ? `<p class="note">${esc(b.note)}</p>` : "";
    return `<li class="b">${cover}<div><a href="${esc(b.url)}" rel="noopener noreferrer" target="_blank">${esc(b.title)}</a><small>${esc(domainOf(b.url))}</small>${
      b.excerpt && shows("descriptions") ? `<p>${esc(b.excerpt)}</p>` : ""
    }${note}${quotes}${tags ? `<div>${tags}</div>` : ""}</div></li>`;
  };
  const section = (list: Node[], depth: number): string => {
    const links = list.filter((n) => n.type === "bookmark" && isWebUrl(n.url));
    const folders = list.filter((n) => n.type === "folder" && deepCount(n));
    const level = Math.min(depth + 2, 6);
    return (
      (links.length ? `<ul>${links.map(item).join("")}</ul>` : "") +
      folders.map((f) => `<section><h${level}>${f.emoji ? esc(f.emoji) + " " : ""}${esc(f.title)}</h${level}>${section(f.children, depth + 1)}</section>`).join("")
    );
  };
  const count = nodes.reduce((n, x) => n + (x.type === "folder" ? deepCount(x) : 1), 0);
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="${theme === "auto" ? "light dark" : theme}">
<title>${esc(opts.title)}</title>
<style>
${theme === "dark" ? DARK : LIGHT}${theme === "auto" ? `\n@media (prefers-color-scheme:dark){${DARK}}` : ""}
body{margin:0 auto;padding:32px 16px 64px;max-width:860px;background:var(--bg);color:var(--text);font:16px/1.5 system-ui,sans-serif}
h1{margin:0 0 4px}header p,small,.b p{color:var(--dim)}input{width:100%;box-sizing:border-box;margin:16px 0 8px;padding:10px 14px;border:1px solid var(--line);border-radius:10px;background:var(--card);color:inherit;font:inherit}
ul{list-style:none;margin:0;padding:0;display:grid;gap:8px}section{margin-top:28px}
.b{display:flex;gap:14px;padding:12px;border:1px solid var(--line);border-radius:12px;background:var(--card)}.b img{width:112px;height:72px;object-fit:cover;border-radius:8px;flex:none}.b>div{min-width:0}
a{color:inherit;font-weight:600;text-decoration:none;overflow-wrap:anywhere}a:hover{color:var(--accent);text-decoration:underline}small{display:block}.b p{margin:4px 0;font-size:14px}.b .note{color:var(--text);white-space:pre-wrap}
blockquote{margin:6px 0;padding:2px 10px;border-left:3px solid var(--accent);font-size:14px}.tag{color:var(--accent);font-size:13px}[hidden]{display:none!important}footer{margin-top:40px;color:var(--dim);font-size:13px}
</style></head><body>
<header><h1>${esc(opts.title)}</h1><p>${count.toLocaleString("en")} bookmark${count === 1 ? "" : "s"}</p></header>
<input type="search" placeholder="Filter…" aria-label="Filter bookmarks">
<main>${section(nodes, 0)}</main>
<footer>Made with <a href="https://github.com/VanguardArts/Leaflet">Leaflet</a></footer>
<script>
const items=[...document.querySelectorAll(".b")],sections=[...document.querySelectorAll("section")].reverse();
document.querySelector("input").addEventListener("input",e=>{const w=e.target.value.toLowerCase().split(/\\s+/).filter(Boolean);
for(const i of items){const t=i.textContent.toLowerCase();i.hidden=!w.every(x=>t.includes(x))}
for(const s of sections)s.hidden=!s.querySelector(".b:not([hidden])")});
</script></body></html>
`;
}
