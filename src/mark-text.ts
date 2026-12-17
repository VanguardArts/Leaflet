// Leaflet — find passages in a document and wrap them in <mark>. Used by the
// reader and by the browser extension, so it must not import anything.

const SKIP = /^(SCRIPT|STYLE|NOSCRIPT|TEXTAREA|SELECT|OPTION)$/;

/** Wrap the first occurrence of `text` under `root`. Whitespace is ignored. */
export function markText(root: HTMLElement, text: string, attrs: Record<string, string>): HTMLElement[] {
  const wanted = text.replace(/\s+/g, "");
  if (!wanted) return [];
  const doc = root.ownerDocument;
  const walker = doc.createTreeWalker(root, 4 /* text */, {
    acceptNode: (n) => (n.parentElement && SKIP.test(n.parentElement.tagName) ? 2 : 1),
  });
  let hay = "";
  const nodes: Text[] = [];
  const starts: number[] = [];
  while (walker.nextNode()) {
    const n = walker.currentNode as Text;
    nodes.push(n);
    starts.push(hay.length);
    hay += n.data.replace(/\s+/g, "");
  }
  const from = hay.indexOf(wanted);
  if (from < 0) return [];
  const to = from + wanted.length;
  const marks: HTMLElement[] = [];
  nodes.forEach((n, i) => {
    const first = starts[i];
    const last = i + 1 < starts.length ? starts[i + 1] : hay.length;
    if (last <= from || first >= to || first === last) return;
    // Translate positions without whitespace back to positions in the node.
    // Spaces around inner elements belong to the passage too.
    const a = from > first ? rawOffset(n.data, from - first, false) : from === first ? rawOffset(n.data, 0, false) : 0;
    const b = to <= last ? rawOffset(n.data, to - first, true) : n.data.length;
    const range = doc.createRange();
    range.setStart(n, a);
    range.setEnd(n, b);
    const mark = doc.createElement("mark");
    for (const [k, v] of Object.entries(attrs)) mark.setAttribute(k, v);
    range.surroundContents(mark);
    marks.push(mark);
  });
  return marks;
}

function rawOffset(data: string, count: number, end: boolean): number {
  let seen = 0;
  for (let i = 0; i < data.length; i++) {
    if (/\s/.test(data[i])) continue;
    if (!end && seen === count) return i;
    seen++;
    if (end && seen === count) return i + 1;
  }
  return data.length;
}

export function unmark(root: HTMLElement, selector: string): void {
  root.querySelectorAll(selector).forEach((m) => {
    const parent = m.parentNode!;
    m.replaceWith(...Array.from(m.childNodes));
    parent.normalize();
  });
}
