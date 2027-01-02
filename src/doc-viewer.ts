// Leaflet — reading PDF and EPUB files inside the app, with highlights.

import type { PDFDocumentProxy, RenderTask } from "pdfjs-dist";
import { openLink, openStoredFile } from "./actions";
import { native } from "./backend";
import { CHAPTER_LINK, openEpub } from "./epub";
import { highlightBar, type Passage } from "./highlight-bar";
import { markText, unmark } from "./mark-text";
import type { Node } from "./model";
import { getNode, touchVisit, isInTrash } from "./store";
import { h, openModal, showToast, toast, type ModalHandle } from "./ui";
import { isWebUrl } from "./urls";
import { readerLook } from "./reader-look";
import { tr } from "./i18n";

export const canView = (node: Pick<Node, "file"> | null | undefined): boolean => /\.(pdf|epub)$/i.test(node?.file ?? "");

// ---------------------------------------------------------------------------
// Where the user stopped reading, on this device
// ---------------------------------------------------------------------------

const PLACES_KEY = "leaflet.reading";
type Place = [id: string, page: number];

function places(): Place[] {
  try {
    const x = JSON.parse(localStorage.getItem(PLACES_KEY) ?? "[]");
    return Array.isArray(x) ? x : [];
  } catch {
    return [];
  }
}
function rememberPlace(id: string, page: number): void {
  const rest = places().filter((p) => p[0] !== id);
  localStorage.setItem(PLACES_KEY, JSON.stringify([...(page > 1 ? [[id, page] as Place] : []), ...rest].slice(0, 300)));
}

// ---------------------------------------------------------------------------

/** What the controls below the document need from either kind. */
interface View {
  pages: number;
  goTo: (page: number) => void;
  zoom?: (factor: number) => void;
  /** Its text can have another font, size and color. */
  text?: boolean;
  /** Titles to jump to, with their page. */
  contents: { title: string; page: number }[];
  close: () => void;
}

/** Draw the highlights that belong to one page. */
function drawHighlights(el: HTMLElement, id: string, page: number): void {
  unmark(el, "mark.hl");
  for (const x of getNode(id)?.highlights ?? []) {
    if (x.page && x.page !== page) continue;
    for (const m of markText(el, x.text, { class: `hl hl-${x.color}`, "data-hl": x.id })) if (x.note) m.title = x.note;
  }
}

/** Open a stored PDF or EPUB file, at a highlight when one is given. */
export async function openDocument(id: string, highlightId?: string): Promise<void> {
  const node = getNode(id);
  if (!node?.file || !canView(node)) return;
  const done = showToast(tr("Opening…"), undefined, 60_000);
  let bytes: Uint8Array;
  try {
    bytes = new Uint8Array(await native<ArrayBuffer>("read_file", { name: node.file }));
  } catch (e) {
    done();
    return toast(tr("Couldn't open the file: {0}", e instanceof Error ? e.message : e), { label: tr("Other app"), run: () => void openStoredFile(node.file!) });
  }
  const wanted = node.highlights?.find((x) => x.id === highlightId);
  const start = wanted?.page ?? places().find((p) => p[0] === id)?.[1] ?? 1;
  let view: View | null = null;
  const m = openModal(node.title, { wide: true, className: "reader-modal doc-modal", onClose: () => view?.close() });
  const where = h("input.doc-page", { type: "number", min: "1", value: String(start), "aria-label": tr("Page") });
  const onPage = (page: number) => {
    where.value = String(page);
    const c = view?.contents.filter((x) => x.page <= page).pop();
    contents.value = c ? String(view!.contents.indexOf(c)) : "";
    rememberPlace(id, page);
  };
  const contents = h("select.doc-contents", { "aria-label": tr("Contents"), title: tr("Contents") });
  try {
    view = /\.pdf$/i.test(node.file) ? await pdfView(m, id, bytes, start, onPage) : epubView(m, id, bytes, start, onPage);
  } catch (e) {
    m.close();
    const why = (e as Error)?.name === "PasswordException" ? tr("it is protected with a password") : e instanceof Error ? e.message : String(e);
    return toast(tr("Couldn't show the file: {0}", why), { label: tr("Other app"), run: () => void openStoredFile(node.file!) });
  } finally {
    done();
  }
  if (!m.root.isConnected) return view.close(); // closed while it was loading
  if (!isInTrash(id)) touchVisit(id);

  const v = view;
  const step = (by: number) => v.goTo(Math.min(v.pages, Math.max(1, Number(where.value) + by)));
  where.max = String(v.pages);
  where.addEventListener("change", () => v.goTo(Math.min(v.pages, Math.max(1, Math.floor(Number(where.value)) || 1))));
  contents.append(h("option", { value: "", textContent: tr("Contents"), disabled: true }), ...v.contents.map((c, i) => h("option", { value: String(i), textContent: c.title })));
  contents.hidden = !v.contents.length;
  contents.addEventListener("change", () => v.goTo(v.contents[Number(contents.value)].page));
  const button = (text: string, title: string, run: () => void) => h("button.btn.secondary.doc-btn", { type: "button", textContent: text, title, "aria-label": title, onclick: run });
  m.footer.append(
    contents,
    h("span.doc-pages", {}, button("‹", tr("Previous page"), () => step(-1)), where, h("span.muted", { textContent: tr("of {0}", v.pages) }), button("›", tr("Next page"), () => step(1))),
    ...(v.text ? [readerLook(m)] : []),
    ...(v.zoom ? [h("span.doc-zoom", {}, button("−", tr("Smaller"), () => v.zoom!(1 / 1.2)), button("+", tr("Larger"), () => v.zoom!(1.2)))] : []),
    h("button.btn.secondary", { type: "button", textContent: tr("Other app"), title: tr("Open the file in another app"), onclick: () => void openStoredFile(node.file!) }),
    ...(isWebUrl(node.url) ? [h("button.btn.secondary", { type: "button", textContent: tr("Open original"), onclick: () => void openLink(node.url) })] : []),
  );
  onPage(start);
  if (wanted) void showMark(m.body, wanted.id);
}

/** Scroll to a highlight once its page is drawn. */
async function showMark(body: HTMLElement, id: string): Promise<void> {
  for (let i = 0; i < 40; i++) {
    const mark = body.querySelector(`mark[data-hl="${CSS.escape(id)}"]`);
    if (mark) return mark.scrollIntoView({ block: "center" });
    await new Promise((r) => setTimeout(r, 100));
  }
}

// ---------------------------------------------------------------------------
// EPUB
// ---------------------------------------------------------------------------

function epubView(m: ModalHandle, id: string, bytes: Uint8Array, start: number, onPage: (page: number) => void): View {
  const chapters = openEpub(bytes);
  const body = h("article.reader-body");
  let page = 0;
  const goTo = (n: number) => {
    if (n !== page) {
      page = Math.min(chapters.length, Math.max(1, n));
      body.innerHTML = chapters[page - 1].html();
      drawHighlights(body, id, page);
      next.hidden = page === chapters.length;
      onPage(page);
    }
    m.body.scrollTop = 0;
  };
  const next = h("button.btn.secondary.doc-next", { type: "button", textContent: tr("Next chapter"), onclick: () => goTo(page + 1) });
  m.body.append(body, next);
  body.addEventListener("click", (e) => {
    const a = (e.target as HTMLElement).closest("a");
    if (!a) return;
    e.preventDefault();
    if (a.href.startsWith(CHAPTER_LINK)) goTo(Number(a.href.slice(CHAPTER_LINK.length)) || 1);
    else if (isWebUrl(a.href)) void openLink(a.href);
  });
  highlightBar(m.root, body, id, (sel) => [{ text: sel.toString(), page }], () => drawHighlights(body, id, page));
  goTo(start);
  return { pages: chapters.length, goTo, contents: chapters.map((c, i) => ({ title: c.title, page: i + 1 })), text: true, close: () => {} };
}

// ---------------------------------------------------------------------------
// PDF
// ---------------------------------------------------------------------------

const MAX_PIXELS = 12_000_000;

/** The text of a selection in one page, with its lines apart. */
function textIn(range: Range): string {
  const part = range.cloneContents();
  part.querySelectorAll("br").forEach((b) => b.replaceWith(" "));
  return (part.textContent ?? "").replace(/\s+/g, " ").trim();
}

async function pdfView(m: ModalHandle, id: string, bytes: Uint8Array, start: number, onPage: (page: number) => void): Promise<View> {
  const { openPdf, pdfjs } = await import("./pdf");
  const { doc, close } = await openPdf(bytes);
  const scroller = m.body;
  scroller.classList.add("pdf-pages");
  const first = (await doc.getPage(1)).getViewport({ scale: 1 });
  let zoom = 1;
  let gone = false;
  type Sheet = { el: HTMLElement; n: number; w: number; h: number; task?: RenderTask; drawn: number };
  const sheets: Sheet[] = Array.from({ length: doc.numPages }, (_, i) => ({ el: h("div.pdf-page", { "data-page": String(i + 1) }), n: i + 1, w: first.width, h: first.height, drawn: 0 }));
  // Pages are drawn to fit the window's width; wide screens stop at a readable size.
  const scaleOf = (s: Sheet) => (Math.min(scroller.clientWidth - (scroller.clientWidth < 700 ? 8 : 24), 980) / s.w) * zoom;
  const size = (s: Sheet) => {
    const k = scaleOf(s);
    const before = s.el.offsetHeight;
    s.el.style.width = `${Math.floor(s.w * k)}px`;
    s.el.style.height = `${Math.floor(s.h * k)}px`;
    // Keep what is on screen in place when a page above it changes.
    if (before && s.el.offsetTop + before < scroller.scrollTop) scroller.scrollTop += s.el.offsetHeight - before;
  };
  const clear = (s: Sheet) => {
    s.drawn = 0;
    s.task?.cancel();
    s.task = undefined;
    s.el.replaceChildren();
  };
  const draw = async (s: Sheet) => {
    const turn = (s.drawn = ++turns);
    const stale = () => gone || s.drawn !== turn;
    const page = await doc.getPage(s.n);
    if (stale()) return;
    const plain = page.getViewport({ scale: 1 });
    if (plain.width !== s.w || plain.height !== s.h) {
      [s.w, s.h] = [plain.width, plain.height];
      size(s);
    }
    const scale = scaleOf(s);
    const viewport = page.getViewport({ scale });
    const ratio = Math.min(devicePixelRatio || 1, Math.sqrt(MAX_PIXELS / (viewport.width * viewport.height)));
    const canvas = h("canvas");
    canvas.width = Math.floor(viewport.width * ratio);
    canvas.height = Math.floor(viewport.height * ratio);
    const text = h("div.textLayer");
    text.style.setProperty("--total-scale-factor", String(scale));
    s.el.replaceChildren(canvas, text);
    s.task = page.render({ canvas, viewport, transform: ratio === 1 ? undefined : [ratio, 0, 0, ratio, 0, 0] });
    s.task.promise.catch(() => {}); // scrolled past before it was finished
    const layer = new pdfjs.TextLayer({ textContentSource: await page.getTextContent(), container: text, viewport });
    await layer.render();
    if (stale()) return;
    drawHighlights(text, id, s.n);
    await s.task?.promise;
  };
  let turns = 0;
  const redraw = (s: Sheet) => void draw(s).catch((e) => e?.name !== "RenderingCancelledException" && !gone && console.warn(`Page ${s.n} could not be drawn`, e));

  const near = new Set<Sheet>();
  const watcher = new IntersectionObserver(
    (entries) => {
      for (const e of entries) {
        const s = sheets[Number((e.target as HTMLElement).dataset.page) - 1];
        if (e.isIntersecting && !near.has(s)) {
          near.add(s);
          redraw(s);
        } else if (!e.isIntersecting && near.delete(s)) clear(s);
      }
    },
    { root: scroller, rootMargin: "800px 0px" },
  );
  scroller.append(...sheets.map((s) => s.el));
  sheets.forEach(size);

  let current = start;
  const goTo = (n: number) => {
    const s = sheets[Math.min(sheets.length, Math.max(1, n)) - 1];
    scroller.scrollTop = s.el.offsetTop - 12;
  };
  let waiting = 0;
  scroller.addEventListener("scroll", () => {
    waiting ||= requestAnimationFrame(() => {
      waiting = 0;
      const middle = scroller.scrollTop + scroller.clientHeight / 3;
      // Pages are in order, so look for the last one that starts above.
      let [lo, hi] = [0, sheets.length - 1];
      while (lo < hi) {
        const mid = (lo + hi + 1) >> 1;
        if (sheets[mid].el.offsetTop <= middle) lo = mid;
        else hi = mid - 1;
      }
      if (lo + 1 !== current) onPage((current = lo + 1));
    });
  });
  const relayout = () => {
    const at = current;
    const inside = (scroller.scrollTop - sheets[at - 1].el.offsetTop) / (sheets[at - 1].el.offsetHeight || 1);
    sheets.forEach(size);
    scroller.scrollTop = sheets[at - 1].el.offsetTop + inside * sheets[at - 1].el.offsetHeight;
    near.forEach((s) => (clear(s), redraw(s)));
  };
  let width = scroller.clientWidth;
  let settle: number | undefined;
  const resized = new ResizeObserver(() => {
    if (scroller.clientWidth === width) return;
    width = scroller.clientWidth;
    window.clearTimeout(settle);
    settle = window.setTimeout(relayout, 150);
  });
  resized.observe(scroller);

  const read = (sel: Selection): Passage[] => {
    const range = sel.getRangeAt(0);
    const out: Passage[] = [];
    // One highlight for each page, as a page is drawn on its own.
    for (const s of near) {
      const text = s.el.querySelector(".textLayer");
      if (!text || !range.intersectsNode(text)) continue;
      const part = document.createRange();
      part.selectNodeContents(text);
      if (range.compareBoundaryPoints(Range.START_TO_START, part) > 0) part.setStart(range.startContainer, range.startOffset);
      if (range.compareBoundaryPoints(Range.END_TO_END, part) < 0) part.setEnd(range.endContainer, range.endOffset);
      out.push({ text: textIn(part), page: s.n });
    }
    return out.sort((a, b) => a.page! - b.page!);
  };
  highlightBar(m.root, scroller, id, read, () => {
    for (const s of near) {
      const text = s.el.querySelector<HTMLElement>(".textLayer");
      if (text) drawHighlights(text, id, s.n);
    }
  });
  if (start > 1) goTo(start);
  sheets.forEach((s) => watcher.observe(s.el));

  return {
    pages: doc.numPages,
    goTo,
    zoom: (f) => {
      zoom = Math.min(4, Math.max(0.5, zoom * f));
      relayout();
    },
    contents: await outline(doc).catch(() => []),
    close: () => {
      gone = true;
      watcher.disconnect();
      resized.disconnect();
      sheets.forEach(clear);
      void close();
    },
  };
}

async function outline(doc: PDFDocumentProxy): Promise<View["contents"]> {
  const out: View["contents"] = [];
  const add = async (items: Awaited<ReturnType<PDFDocumentProxy["getOutline"]>>, depth: number) => {
    for (const x of items ?? []) {
      if (out.length >= 300) return;
      const dest = typeof x.dest === "string" ? await doc.getDestination(x.dest) : x.dest;
      const ref = dest?.[0];
      const page = ref && typeof ref === "object" ? await doc.getPageIndex(ref as never).catch(() => -1) : Number.isInteger(ref) ? Number(ref) : -1;
      if (page >= 0) out.push({ title: "\u00a0\u00a0".repeat(depth) + x.title, page: page + 1 });
      if (depth < 2) await add(x.items, depth + 1);
    }
  };
  await add(await doc.getOutline(), 0);
  return out;
}
