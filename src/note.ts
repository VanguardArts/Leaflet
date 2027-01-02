// Leaflet — shows notes with simple Markdown: headings, lists, quotes, bold,
// italic, strikethrough, code and links. Builds elements directly, so nothing
// written in a note can run or load anything.

import { h } from "./ui";

// No lookbehind here: older system WebViews refuse to load a script that has it.
const INLINE = /(`+)(.+?)\1|\*\*(\S(?:.*?\S)??)\*\*|~~(\S(?:.*?\S)??)~~|\*([^\s*](?:[^*]*[^\s*])?)\*(?!\w)|_([^\s_](?:.*?\S)??)_(?!\w)|\[([^\]\n]+)\]\((https?:\/\/[^\s()]*(?:\([^\s()]*\)[^\s()]*)*)\)|(https?:\/\/[^\s<>"]+)/;

const link = (url: string, children: (Node | string)[]): HTMLElement => {
  const a = h("a", { href: url, rel: "noopener noreferrer" });
  a.append(...children);
  return a;
};

function inline(text: string, depth = 0): (Node | string)[] {
  const out: (Node | string)[] = [];
  let before = "";
  const wrap = (tag: string, inner: string) => {
    const el = document.createElement(tag);
    el.append(...inline(inner, depth + 1));
    return el;
  };
  while (text) {
    const m = depth < 8 ? INLINE.exec(text) : null;
    if (!m) break;
    if (m.index) out.push((before = text.slice(0, m.index)));
    // snake_case and 2*3*4 are not emphasis.
    if ((m[5] || m[6]) && /\w$/.test(before)) {
      out.push((before = m[0][0]));
      text = text.slice(m.index + 1);
      continue;
    }
    let used = m[0].length;
    if (m[1]) out.push(h("code", { textContent: m[2] }));
    else if (m[3]) out.push(wrap("strong", m[3]));
    else if (m[4]) out.push(wrap("s", m[4]));
    else if (m[5] || m[6]) out.push(wrap("em", m[5] ?? m[6]));
    else if (m[7]) out.push(link(m[8], inline(m[7], 8)));
    else {
      // Punctuation after an address belongs to the sentence.
      let url = m[9].replace(/[.,;:!?'*_~]+$/, "");
      if (url.endsWith(")") && !url.includes("(")) url = url.slice(0, -1);
      used = url.length;
      out.push(link(url, [url]));
    }
    before = text[m.index + used - 1];
    text = text.slice(m.index + used);
  }
  if (text) out.push(text);
  return out;
}

const LIST = /^\s*(?:([-*+])|(\d{1,9})[.)])\s+(.*)$/;

/** A note as elements. Single line breaks are kept, as they were typed. */
export function renderNote(note: string): DocumentFragment {
  const out = document.createDocumentFragment();
  const lines = note.replace(/\r\n?/g, "\n").split("\n");
  let i = 0;
  const block = (tag: string, text: string[]) => {
    const el = document.createElement(tag);
    text.forEach((t, n) => el.append(...(n ? [document.createElement("br")] : []), ...inline(t)));
    return el;
  };
  while (i < lines.length) {
    const line = lines[i];
    const heading = /^(#{1,6})\s+(.+?)\s*#*$/.exec(line);
    if (!line.trim()) i++;
    else if (/^\s*```/.test(line)) {
      const code: string[] = [];
      for (i++; i < lines.length && !/^\s*```/.test(lines[i]); i++) code.push(lines[i]);
      i++;
      out.append(h("pre", {}, h("code", { textContent: code.join("\n") })));
    } else if (heading) {
      out.append(block(`h${Math.min(heading[1].length + 2, 6)}`, [heading[2]]));
      i++;
    } else if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) {
      out.append(document.createElement("hr"));
      i++;
    } else if (/^\s*>/.test(line)) {
      const quote: string[] = [];
      for (; i < lines.length && /^\s*>/.test(lines[i]); i++) quote.push(lines[i].replace(/^\s*>\s?/, ""));
      out.append(block("blockquote", quote));
    } else if (LIST.test(line)) {
      const first = LIST.exec(line)!;
      const list = document.createElement(first[2] ? "ol" : "ul");
      if (first[2] && Number(first[2]) !== 1) (list as HTMLOListElement).start = Number(first[2]);
      for (let m; i < lines.length && (m = LIST.exec(lines[i])) && !m[2] === !first[2]; i++) list.append(block("li", [m[3]]));
      out.append(list);
    } else {
      const text: string[] = [];
      do text.push(lines[i++]);
      while (i < lines.length && lines[i].trim() && !LIST.test(lines[i]) && !/^\s*(>|```|#{1,6}\s)/.test(lines[i]));
      out.append(block("p", text));
    }
  }
  return out;
}

/** A note on one line, without the signs that format it. */
export function plainNote(note: string): string {
  if (!/[*_~`#>[\]\n-]/.test(note)) return note;
  // Only the start can show in a list, so long notes cost nothing there.
  const box = renderNote(note.slice(0, 600));
  for (const e of box.querySelectorAll("br, p, li, h3, h4, h5, h6, blockquote, pre, hr")) e.after(" ");
  return (box.textContent ?? "").replace(/\s+/g, " ").trim();
}
