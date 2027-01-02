// Leaflet — which links count as broken, and checking them again by itself.

import { checkLinks, isTauri, type LinkStatus } from "./backend";
import { allBookmarks, nowSeconds, type Node } from "./model";
import { getNode, patchSilently, state } from "./store";
import { isWebUrl } from "./urls";

/** gone: the page does not exist. normal: nor the site. strict: any failure. */
export type LinkRules = "gone" | "normal" | "strict";

export function isDead(s: Pick<LinkStatus, "status" | "ok" | "reason">, rules: LinkRules): boolean {
  if (s.status === 404 || s.status === 410) return true;
  if (rules === "gone") return false;
  return s.reason === "address" || (rules === "strict" && !s.ok);
}

/** Without a connection, every address is unknown: that says nothing about the links. */
export const looksOffline = (found: Pick<LinkStatus, "status">[]): boolean => found.length > 0 && found.every((s) => !s.status);

const BATCH = 12;
const EVERY_MS = 60_000;

/** The links whose last check is oldest, among those due. */
export function dueLinks(nodes: Node[], days: number, now: number): Node[] {
  if (!days) return [];
  return nodes
    .filter((n) => isWebUrl(n.url) && (n.checkedAt ?? 0) < now - days * 86_400)
    .sort((a, b) => (a.checkedAt ?? 0) - (b.checkedAt ?? 0))
    .slice(0, BATCH);
}

let busy = false;

async function checkSome(): Promise<void> {
  if (busy || document.hidden || navigator.onLine === false) return;
  const due = dueLinks(allBookmarks(state.lib.forest).map((i) => i.node), state.settings.linkDays, nowSeconds());
  if (!due.length) return;
  busy = true;
  try {
    const found = await checkLinks(due.map((n) => n.url));
    // A single link that fails is not enough to tell.
    if (looksOffline(found) && found.length > 1) return;
    found.forEach((s, i) => {
      // Skipped when it was edited in the meantime.
      if (getNode(due[i].id)?.url === s.url) patchSilently(due[i].id, { checkedAt: nowSeconds(), broken: isDead(s, state.settings.linkRules) || undefined });
    });
  } catch (e) {
    console.warn("background link check failed:", e);
  } finally {
    busy = false;
  }
}

/** A few links a minute while Leaflet is open, if the user wants that. */
export function initLinkChecks(): void {
  if (isTauri()) window.setInterval(() => void checkSome(), EVERY_MS);
}
