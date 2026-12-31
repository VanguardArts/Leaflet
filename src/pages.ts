// Leaflet — saved page copies: making them, searching them, and the reader.

import { native, fetchFullPage, isAndroid, isTauri } from "./backend";
import { openLink, runBatch } from "./actions";
import { HIGHLIGHT_COLORS, nowSeconds, walk, type HighlightColor, type Node } from "./model";
import { forDisplay, makeExact, type Loader } from "./exact-copy";
import { inlineImages, makeCopy, remoteImages, sanitize, type PageCopy } from "./page-copy";
import { addHighlight, getNode, libraryVersion, notify, patchSilently, state } from "./store";
import { markText, unmark } from "./mark-text";
import { esc, formatDateTime, h, openModal, promptDialog, showToast, toast } from "./ui";
import { isWebUrl } from "./urls";

const loader: Loader = {
  styles: (urls) => (urls.length ? native("fetch_styles", { urls }) : Promise.resolve({})),
  assets: (urls) => (urls.length ? native("fetch_images", { urls, fonts: true }) : Promise.resolve({})),
};

/** Save a readable copy of a bookmarked page, and an exact one when wanted. `html` is used when given. */
export async function archivePage(id: string, html?: string, exact = state.settings.autoExact): Promise<void> {
  const node = getNode(id);
  if (!node || !isWebUrl(node.url)) throw new Error("Only web pages can be saved");
  const page = html ? { html, finalUrl: node.url } : await fetchFullPage(node.url);
  const copy = makeCopy(page.html, page.finalUrl, nowSeconds());
  if (copy.text.length < 40) throw new Error("it has no text until its scripts run. Save it with the browser extension instead.");
  const images = remoteImages(copy.html);
  if (images.length) {
    copy.html = inlineImages(copy.html, await native<Record<string, string>>("fetch_images", { urls: images }));
  }
  if (!getNode(id)) return; // deleted in the meantime
  await native("save_page", { id, page: JSON.stringify(copy) });
  patchSilently(id, { archivedAt: copy.savedAt });
  if (exact) await saveExact(id, page);
}

/** Save a copy of a new bookmark in the background, if the user wants copies. */
export async function keepCopy(id: string, html?: string): Promise<void> {
  if (!isTauri() || !state.settings.autoArchive) return;
  await archivePage(id, html).catch(() => {}); // the bookmark itself is stored
}

async function saveExact(id: string, page: { html: string; finalUrl: string }): Promise<void> {
  const html = await makeExact(page.html, page.finalUrl, loader);
  if (getNode(id)) await native("save_exact", { id, html });
}

export async function archiveMany(ids: string[]): Promise<void> {
  if (!isTauri()) return toast("Saving pages needs the Leaflet app.");
  const targets = ids.filter((id) => isWebUrl(getNode(id)?.url ?? ""));
  if (!targets.length) return toast("Nothing to save.");
  if (targets.length === 1) {
    toast("Saving a copy…", undefined, 1500);
    try {
      await archivePage(targets[0]);
      toast("Page saved", { label: "Read", run: () => void openReader(targets[0]) });
    } catch (e) {
      toast(`Couldn't save the page: ${e instanceof Error ? e.message : e}`);
    }
    return;
  }
  const ok = await runBatch("Saving page copies", targets, 4, (id) => archivePage(id), "saved");
  toast(`Saved ${ok.toLocaleString()} of ${targets.length.toLocaleString()} pages`);
}

/** Bookmarks whose saved page or file contains each term. */
export async function contentHits(terms: string[]): Promise<Map<string, Set<string>>> {
  const wanted = [...new Set(terms)].filter((t) => t.length > 1);
  if (!wanted.length || !isTauri()) return new Map();
  const hits = await native<string[][]>("search_pages", { terms: wanted }).catch(() => [] as string[][]);
  return new Map(wanted.map((t, i) => [t, new Set(hits[i])]));
}

/** Look for the search words inside saved pages, then refresh the list. */
let seq = 0;
let timer: number | undefined;
export function searchPages(terms: string[]): void {
  const mine = ++seq;
  window.clearTimeout(timer);
  const wanted = [...new Set(terms)].filter((t) => t.length > 1);
  if (!wanted.length || !isTauri()) return;
  timer = window.setTimeout(async () => {
    const hits = await contentHits(wanted);
    if (mine !== seq || ![...hits.values()].some((x) => x.size)) return;
    state.contentHits = hits;
    notify();
  }, 80);
}

/** Delete stored copies and files that no bookmark uses any more. */
export async function pruneStorage(): Promise<void> {
  const used: Node[] = [];
  const add = (n: Node) => void used.push(n);
  walk(state.lib.forest, add);
  for (const t of state.lib.trash) walk([t.node], add);
  const freed = await native<number>("prune_assets", { pages: used.map((n) => n.id), files: used.filter((n) => n.file).map((n) => n.file) });
  toast(freed ? `Freed ${(freed / 1048576).toFixed(1)} MB` : "Nothing to clean up");
}

// ---------------------------------------------------------------------------
// Reader
// ---------------------------------------------------------------------------

export async function openReader(id: string): Promise<void> {
  const node = getNode(id);
  if (!node) return;
  const raw = await native<string | null>("read_page", { id }).catch(() => null);
  if (!raw) return toast("There is no saved copy of this page on this device.", { label: "Save one", run: () => void archiveMany([id]) });
  const copy = JSON.parse(raw) as PageCopy;
  showReader(node, copy);
}

export function showReader(node: Node, copy: PageCopy): void {
  const m = openModal("Reader", { wide: true, className: "reader-modal" });
  const body = h("article.reader-body");
  // Cleaned again on every read: the file may come from a shared folder.
  body.innerHTML = sanitize(copy.html);
  if (!state.settings.remoteImages) body.querySelectorAll('img[src^="http"]').forEach((i) => i.remove());
  body.querySelectorAll("img").forEach((i) => i.setAttribute("referrerpolicy", "no-referrer"));
  const byline = [copy.byline, copy.siteName].filter(Boolean).join(" · ");
  const head = h(
    "header.reader-head",
    {},
    h("h1", { textContent: copy.title }),
    h("p.muted", { textContent: `${byline ? byline + " · " : ""}Saved ${formatDateTime(copy.savedAt)}` }),
  );
  m.body.append(head, body);

  let drawn = -1;
  const draw = () => {
    if (drawn === libraryVersion()) return;
    drawn = libraryVersion();
    unmark(body, "mark.hl");
    for (const x of getNode(node.id)?.highlights ?? []) {
      for (const el of markText(body, x.text, { class: `hl hl-${x.color}` })) if (x.note) el.title = x.note;
    }
  };
  draw();

  const bar = h("div.reader-selection", { hidden: true });
  const save = (color: HighlightColor, note?: string) => {
    const text = getSelection()?.toString() || pendingText;
    if (addHighlight(node.id, { text, color, note })) draw();
    getSelection()?.removeAllRanges();
    bar.hidden = true;
  };
  let pendingText = "";
  for (const c of HIGHLIGHT_COLORS) {
    bar.append(h("button.hl-dot", { type: "button", class: `hl-${c}`, title: `Highlight in ${c}`, "aria-label": `Highlight in ${c}`, onmousedown: (e: Event) => e.preventDefault(), onclick: () => save(c) }));
  }
  bar.append(
    h("button.btn.small.secondary", {
      type: "button",
      textContent: "With note…",
      onmousedown: (e: Event) => e.preventDefault(),
      onclick: async () => {
        const text = pendingText;
        const note = await promptDialog("Highlight with a note", "Note", "", { confirm: "Save" });
        if (note === null) return;
        getSelection()?.removeAllRanges();
        pendingText = text;
        save("yellow", note);
      },
    }),
  );
  m.root.append(bar);
  const offer = () => {
    const sel = getSelection();
    const text = sel?.toString().trim() ?? "";
    bar.hidden = !text || !sel!.rangeCount || !body.contains(sel!.getRangeAt(0).commonAncestorContainer);
    if (!bar.hidden) pendingText = text;
  };
  body.addEventListener("mouseup", offer);
  if (isAndroid()) {
    // Selecting by touch sends no mouse events. Wait a moment before hiding
    // the colors: touching one of them ends the selection first.
    let timer: number | undefined;
    const changed = () => {
      if (!m.root.isConnected) return document.removeEventListener("selectionchange", changed);
      window.clearTimeout(timer);
      timer = window.setTimeout(offer, 350);
    };
    document.addEventListener("selectionchange", changed);
  }
  body.addEventListener("click", (e) => {
    const a = (e.target as HTMLElement).closest("a");
    if (!a) return;
    e.preventDefault();
    if (isWebUrl(a.href)) void openLink(a.href);
  });
  m.footer.append(
    h("span.muted.footer-hint", { textContent: "Select text to highlight it" }),
    h("button.btn.secondary", { type: "button", textContent: "Exact copy", title: "Show the page with its own layout; made now if there is none yet", onclick: () => (m.close(), void openExact(node.id)) }),
    h("button.btn.secondary", { type: "button", textContent: "Save again", title: "Download the page again and replace this copy", onclick: () => (m.close(), void archiveMany([node.id])) }),
    h("button.btn.primary", { type: "button", textContent: "Open original", onclick: () => void openLink(node.url) }),
  );
}

// ---------------------------------------------------------------------------
// Exact copies
// ---------------------------------------------------------------------------

export async function openExact(id: string): Promise<void> {
  const node = getNode(id);
  if (!node) return;
  let html = await native<string | null>("read_exact", { id }).catch(() => null);
  if (!html) {
    const making = showToast("Making an exact copy…", undefined, 60_000);
    try {
      // A readable copy may come from the browser, where the user was signed
      // in, so one that exists is not replaced.
      if (node.archivedAt) await saveExact(id, await fetchFullPage(node.url));
      else await archivePage(id, undefined, true);
      html = await native<string | null>("read_exact", { id });
    } catch (e) {
      toast(`Couldn't make an exact copy: ${e instanceof Error ? e.message : e}`);
      return;
    } finally {
      making();
    }
    if (!html) return;
    toast("Exact copy saved");
  }
  showExact(node, html);
}

export function showExact(node: Node, html: string): void {
  const m = openModal(node.title, { wide: true, className: "exact-modal" });
  // The empty sandbox allows no scripts, forms, pop-ups or navigation.
  const frame = h("iframe.exact-frame", { title: `Exact copy of ${node.title}` });
  frame.setAttribute("sandbox", "");
  frame.srcdoc = forDisplay(html);
  m.body.append(frame);
  m.footer.append(
    h("span.muted.footer-hint", { textContent: "Saved with its layout; scripts and videos are left out" }),
    h("button.btn.secondary", { type: "button", textContent: "Readable copy", onclick: () => (m.close(), void openReader(node.id)) }),
    h("button.btn.primary", { type: "button", textContent: "Open original", onclick: () => void openLink(node.url) }),
  );
}

// ---------------------------------------------------------------------------
// Highlights in the details panel
// ---------------------------------------------------------------------------

export function highlightCard(x: { text: string; color: string; note?: string }, actions: HTMLElement | null): HTMLElement {
  return h(
    "div.hl-card",
    { class: `hl-edge-${x.color}` },
    h("blockquote", { html: esc(x.text) }),
    x.note ? h("p.hl-note", { textContent: x.note }) : null,
    actions,
  );
}
