// Leaflet — the row of colors that appears when text is selected in the
// reader or in the document viewer.

import { isAndroid } from "./backend";
import { HIGHLIGHT_COLORS, type HighlightColor } from "./model";
import { addHighlight } from "./store";
import { h, promptDialog } from "./ui";
import { tr } from "./i18n";

export const COLOR_NAMES: Record<HighlightColor, string> = { yellow: tr("yellow"), green: tr("green"), blue: tr("blue"), pink: tr("pink"), purple: tr("purple") };

/** Selected text, and the page of the document that it is on. */
export interface Passage {
  text: string;
  page?: number;
}

/**
 * Offer colors for text selected inside `scope`. `read` turns the selection
 * into passages; `saved` runs after they were stored.
 */
export function highlightBar(root: HTMLElement, scope: HTMLElement, id: string, read: (sel: Selection) => Passage[], saved: () => void): void {
  const bar = h("div.reader-selection", { hidden: true });
  let pending: Passage[] = [];
  const save = (passages: Passage[], color: HighlightColor, note?: string) => {
    // A note belongs to the whole selection, so it is kept once.
    passages.forEach((p, i) => addHighlight(id, { ...p, color, note: i ? undefined : note }));
    getSelection()?.removeAllRanges();
    bar.hidden = true;
    saved();
  };
  for (const c of HIGHLIGHT_COLORS) {
    bar.append(h("button.hl-dot", { type: "button", class: `hl-${c}`, title: tr("Highlight: {0}", COLOR_NAMES[c]), "aria-label": tr("Highlight: {0}", COLOR_NAMES[c]), onmousedown: (e: Event) => e.preventDefault(), onclick: () => save(pending, c) }));
  }
  bar.append(
    h("button.btn.small.secondary", {
      type: "button",
      textContent: tr("With note…"),
      onmousedown: (e: Event) => e.preventDefault(),
      onclick: async () => {
        const passages = pending;
        const note = await promptDialog(tr("Highlight with a note"), tr("Note"), "", { confirm: tr("Save") });
        if (note !== null) save(passages, "yellow", note);
      },
    }),
  );
  root.append(bar);
  const offer = () => {
    const sel = getSelection();
    const inside = !!sel?.rangeCount && !sel.isCollapsed && scope.contains(sel.getRangeAt(0).commonAncestorContainer);
    const passages = inside ? read(sel!).filter((p) => p.text.trim()) : [];
    bar.hidden = !passages.length;
    if (passages.length) pending = passages;
  };
  scope.addEventListener("mouseup", () => setTimeout(offer)); // a click clears the selection only afterwards
  if (!isAndroid()) return;
  // Selecting by touch sends no mouse events. Wait a moment before hiding
  // the colors: touching one of them ends the selection first.
  let timer: number | undefined;
  const changed = () => {
    if (!root.isConnected) return document.removeEventListener("selectionchange", changed);
    window.clearTimeout(timer);
    timer = window.setTimeout(offer, 350);
  };
  document.addEventListener("selectionchange", changed);
}
