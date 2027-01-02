// Leaflet — how saved pages and books look in the reader: font, size, line
// width and page color. Kept on this device.

import { ICON_TEXT } from "./icons";
import { saveSettings, state } from "./store";
import { h, showMenu, type MenuEntry, type ModalHandle } from "./ui";
import { tr } from "./i18n";

export interface ReaderLook {
  font: "sans" | "serif" | "mono";
  /** Percent of the usual size. */
  size: number;
  width: "narrow" | "normal" | "wide";
  page: "app" | "white" | "sepia" | "black";
}

export const READER_LOOK: ReaderLook = { font: "sans", size: 100, width: "normal", page: "app" };
const MIN = 70;
const MAX = 200;

const CHOICES: { key: "font" | "width" | "page"; label: string; options: [string, string][] }[] = [
  { key: "font", label: tr("Font"), options: [["sans", tr("Sans serif")], ["serif", tr("Serif")], ["mono", tr("Monospaced")]] },
  { key: "width", label: tr("Line width"), options: [["narrow", tr("Narrow")], ["normal", tr("Normal")], ["wide", tr("Wide")]] },
  { key: "page", label: tr("Page color"), options: [["app", tr("Like the app")], ["white", tr("White")], ["sepia", tr("Sepia")], ["black", tr("Black")]] },
];

const look = (): ReaderLook => ({ ...READER_LOOK, ...state.settings.reader });

/** Apply the look to a reader window and add the button that changes it. */
export function readerLook(m: ModalHandle): HTMLElement {
  const apply = () => {
    const l = look();
    Object.assign(m.root.dataset, { font: l.font, width: l.width, page: l.page });
    m.root.style.setProperty("--reader-scale", String(l.size / 100));
  };
  const change = (patch: Partial<ReaderLook>) => {
    state.settings.reader = { ...look(), ...patch };
    saveSettings();
    apply();
  };
  // The menu opens again after each choice, to try several.
  const open = (x: number, y: number) => {
    const l = look();
    const step = (by: number) => () => (change({ size: Math.min(MAX, Math.max(MIN, l.size + by)) }), open(x, y));
    const entries: MenuEntry[] = [
      { heading: tr("Text size: {0}%", l.size) },
      { label: tr("Larger"), icon: "+", disabled: l.size >= MAX, run: step(10) },
      { label: tr("Smaller"), icon: "−", disabled: l.size <= MIN, run: step(-10) },
      ...CHOICES.flatMap(({ key, label, options }): MenuEntry[] => [
        { heading: label },
        ...options.map(([id, name]) => ({ label: name, checked: l[key] === id, run: () => (change({ [key]: id }), open(x, y)) })),
      ]),
    ];
    showMenu(entries, x, y);
  };
  apply();
  return h("button.btn.secondary.look-btn", {
    type: "button",
    title: tr("Font, size and colors"),
    "aria-label": tr("Font, size and colors"),
    html: ICON_TEXT,
    onclick: (e: MouseEvent) => {
      const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
      open(r.left, r.top - 8);
    },
  });
}
