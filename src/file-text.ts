// Leaflet — reading the text of added files, so that search can look inside.

import { strFromU8, unzipSync } from "fflate";
import { native, isTauri } from "./backend";
import { allBookmarks, nowSeconds } from "./model";
import { blockText } from "./page-copy";
import { getNode, state } from "./store";

const MAX_TEXT = 2_000_000;
const MAX_ENTRY = 50 * 1024 * 1024;
const MAX_PAGES = 3000;

const PLAIN = /\.(txt|text|md|markdown|rst|org|tex|csv|tsv|json|xml|ya?ml|toml|ini|log|srt|vtt|rtf)$/i;
const MARKUP = /\.(html?|xhtml|svg)$/i;

const squash = (s: string) => s.replace(/\s+/g, " ").trim();

function markupText(source: string): string {
  const doc = new DOMParser().parseFromString(source, "text/html");
  doc.querySelectorAll("script, style").forEach((e) => e.remove());
  return blockText(doc.body);
}

/** Office text is split into runs inside a word, so only paragraphs separate. */
function officeText(xml: string): string {
  return markupText(xml.replace(/<\/(w:p|a:p|text:p|text:h)>|<(w:tab|w:br|text:tab|text:line-break|text:s)\b[^>]*>/g, "$& \u0001").replace(/<[^>]+>/g, "")).replace(/\u0001/g, " ");
}

function zipText(bytes: Uint8Array, wanted: RegExp, read: (s: string) => string): string {
  const files = unzipSync(bytes, { filter: (f) => wanted.test(f.name) && f.originalSize < MAX_ENTRY });
  const names = Object.keys(files).sort((a, b) => a.localeCompare(b, "en", { numeric: true }));
  let out = "";
  for (const n of names) {
    out += " " + read(strFromU8(files[n]));
    if (out.length > MAX_TEXT) break;
  }
  return out;
}

async function pdfText(bytes: Uint8Array): Promise<string> {
  const [pdfjs, worker] = await Promise.all([import("pdfjs-dist/legacy/build/pdf.mjs"), import("pdfjs-dist/legacy/build/pdf.worker.min.mjs?url")]);
  pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
  const task = pdfjs.getDocument({ data: bytes, verbosity: 0 });
  try {
    const doc = await task.promise;
    let out = "";
    for (let i = 1; i <= Math.min(doc.numPages, MAX_PAGES) && out.length < MAX_TEXT; i++) {
      const page = await doc.getPage(i);
      const { items } = await page.getTextContent();
      for (const x of items) if ("str" in x) out += x.str + (x.hasEOL ? " " : "");
      out += " ";
      page.cleanup();
    }
    // Words broken at the end of a line are joined again.
    return out.replace(/(\p{L})- (?=\p{Ll})/gu, "$1");
  } finally {
    await task.destroy();
  }
}

/** Text of a file, or "" when its type has none we can read. */
export async function extractText(name: string, bytes: Uint8Array): Promise<string> {
  let text = "";
  if (/\.pdf$/i.test(name)) text = await pdfText(bytes);
  else if (/\.epub$/i.test(name)) text = zipText(bytes, /\.(x?html?)$/i, (s) => markupText(s));
  else if (/\.docx$/i.test(name)) text = zipText(bytes, /^word\/(document|footnotes|endnotes)\.xml$/, officeText);
  else if (/\.pptx$/i.test(name)) text = zipText(bytes, /^ppt\/(slides|notesSlides)\/[^/]+\.xml$/, officeText);
  else if (/\.od[tp]$/i.test(name)) text = zipText(bytes, /^content\.xml$/, officeText);
  else if (MARKUP.test(name)) text = markupText(strFromU8(bytes));
  else if (PLAIN.test(name)) text = strFromU8(bytes);
  return squash(text.slice(0, MAX_TEXT));
}

async function indexFile(id: string, file: string): Promise<void> {
  let text = "";
  try {
    text = await extractText(file, new Uint8Array(await native<ArrayBuffer>("read_file", { name: file })));
  } catch (e) {
    // Remembered as having no text, so that it is not tried at every start.
    console.warn(`No text read from ${file}`, e);
  }
  const node = getNode(id);
  if (!node) return;
  await native("save_page", { id, page: JSON.stringify({ url: node.url, title: node.title, html: "", text, savedAt: nowSeconds() }) });
}

let running: Promise<void> | null = null;

/** Read the text of added files that have not been read yet, one by one. */
export function indexFiles(): Promise<void> {
  if (!isTauri()) return Promise.resolve();
  running ??= (async () => {
    const files = new Map(allBookmarks(state.lib.forest).filter((i) => i.node.file).map((i) => [i.node.id, i.node.file!]));
    if (!files.size) return;
    for (const id of await native<string[]>("missing_pages", { ids: [...files.keys()] })) {
      const file = files.get(id)!;
      // Not on this device yet (sync brings it later).
      if (!(await native("file_path", { name: file }).then(() => true, () => false))) continue;
      await indexFile(id, file);
    }
  })()
    .catch((e) => console.warn("Reading files for search failed", e))
    .finally(() => (running = null));
  return running;
}
