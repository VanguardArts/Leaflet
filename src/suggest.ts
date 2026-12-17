// Leaflet — tag and collection suggestions, worked out locally from how the
// user filed similar bookmarks. Nothing leaves the device.

import type { Library } from "./model";
import { walk } from "./model";
import { domainOf } from "./urls";

export interface Suggestion {
  tags: string[];
  /** Collection that most bookmarks from this site live in. */
  folderId: string | null;
}

export function suggestFor(lib: Library, url: string, title = ""): Suggestion {
  const domain = domainOf(url);
  const tagScore = new Map<string, number>();
  const folders = new Map<string, number>();
  const known = new Set<string>();
  let fromSite = 0;
  walk(lib.forest, (n, path) => {
    if (n.type !== "bookmark") return;
    for (const t of n.tags ?? []) known.add(t);
    if (!domain || domainOf(n.url) !== domain) return;
    fromSite++;
    for (const t of n.tags ?? []) tagScore.set(t, (tagScore.get(t) ?? 0) + 1);
    const parent = path[path.length - 1];
    if (parent) folders.set(parent.id, (folders.get(parent.id) ?? 0) + 1);
  });
  // Tags on at least a fifth of this site's bookmarks, then tags named in the title.
  for (const [t, c] of tagScore) if (c < Math.max(1, fromSite * 0.2)) tagScore.delete(t);
  const words = ` ${title.toLowerCase().replace(/[^\p{L}\p{N}+#]+/gu, " ")} `;
  for (const t of known) {
    const leaf = t.split("/").pop()!;
    if (leaf.length > 2 && words.includes(` ${leaf} `)) tagScore.set(t, (tagScore.get(t) ?? 0) + fromSite + 1);
  }
  const tags = [...tagScore].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 6).map(([t]) => t);
  const top = [...folders].sort((a, b) => b[1] - a[1])[0];
  return { tags, folderId: top && top[1] >= 2 && top[1] >= fromSite * 0.4 ? top[0] : null };
}
