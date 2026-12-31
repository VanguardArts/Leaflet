// Leaflet — export a collection as an RSS feed, to publish on any web host.

import { allBookmarks, type Node } from "./model";
import type { ShareOptions } from "./share-page";
import { isWebUrl } from "./urls";

const MAX_ITEMS = 200;

/** Text for XML: escaped, without the control characters XML forbids. */
const xml = (s: string) =>
  s
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, "")
    .replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

export function serializeFeed(nodes: Node[], opts: ShareOptions): string {
  const items = allBookmarks(nodes)
    .map((i) => i.node)
    .filter((n) => isWebUrl(n.url))
    .sort((a, b) => (b.addDate ?? 0) - (a.addDate ?? 0))
    .slice(0, MAX_ITEMS)
    .map((n) => {
      const about = [n.excerpt, ...(opts.notes ? [n.note, ...(n.highlights ?? []).map((x) => `“${x.text}”`)] : [])].filter(Boolean).join("\n\n");
      return [
        "    <item>",
        `      <title>${xml(n.title)}</title>`,
        `      <link>${xml(n.url)}</link>`,
        `      <guid isPermaLink="false">${xml(n.id)}</guid>`,
        ...(n.addDate ? [`      <pubDate>${new Date(n.addDate * 1000).toUTCString()}</pubDate>`] : []),
        ...(about ? [`      <description>${xml(about)}</description>`] : []),
        ...(n.tags ?? []).map((t) => `      <category>${xml(t)}</category>`),
        "    </item>",
      ].join("\n");
    });
  return `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0">
  <channel>
    <title>${xml(opts.title)}</title>
    <link>https://github.com/VanguardArts/Leaflet</link>
    <description>${xml(opts.title)}, a collection kept in Leaflet</description>
    <generator>Leaflet</generator>
${items.join("\n")}${items.length ? "\n" : ""}  </channel>
</rss>
`;
}
