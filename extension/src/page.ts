// Leaflet extension — draws saved highlights on the page. Injected on demand.

import { markText, unmark } from "../../src/mark-text";

const COLORS: Record<string, string> = {
  yellow: "rgba(245,197,24,.45)",
  green: "rgba(87,192,74,.4)",
  blue: "rgba(78,161,247,.4)",
  pink: "rgba(240,111,168,.4)",
  purple: "rgba(167,123,243,.4)",
};

(globalThis as any).__leafletDraw = (list: { text: string; color: string; note: string }[]): void => {
  unmark(document.body, "mark[data-leaflet]");
  for (const x of list) {
    const marks = markText(document.body, x.text, { "data-leaflet": "1", ...(x.note ? { title: x.note } : {}) });
    for (const m of marks) m.style.cssText = `background:${COLORS[x.color] ?? COLORS.yellow}!important;color:inherit!important;border-radius:2px`;
  }
};
