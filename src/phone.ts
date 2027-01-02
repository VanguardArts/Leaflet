// Leaflet — what is different on phones: panels that slide in, the back
// button, links shared from other apps, and the color behind the system bars.

import { onBackButtonPress } from "@tauri-apps/api/app";
import { isAndroid, native } from "./backend";
import { closeMenu } from "./ui";
import { findUrl } from "./urls";

const narrow = typeof window !== "undefined" && window.matchMedia ? window.matchMedia("(max-width: 700px)") : null;

/** Whether the narrow layout is showing (see "Phones" in styles.css). */
export const phoneLayout = (): boolean => !!narrow?.matches;

export function onLayoutChange(run: () => void): void {
  narrow?.addEventListener("change", run);
}

export function openDrawer(open: boolean): void {
  document.body.classList.toggle("drawer-open", open);
}

/** Close whatever is in front. False when there was nothing to close. */
function closeFront(): boolean {
  if (document.querySelector(".menu")) closeMenu();
  else if (document.querySelector(".modal-backdrop, .tutorial-backdrop")) {
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
  } else if (document.body.classList.contains("drawer-open")) openDrawer(false);
  else return false;
  return true;
}

export interface PhoneHooks {
  /** Undo the last step into the app: details, selection, search, view. */
  back: () => boolean;
  add: (url: string, title: string) => void;
  files: (paths: string[]) => void;
  noLink: () => void;
}

export function initPhone(hooks: PhoneHooks): void {
  if (!isAndroid()) return;
  void onBackButtonPress(() => {
    if (!closeFront() && !hooks.back()) void native("leave");
  });
  const receive = async () => {
    const { text, title, files } = await native<{ text?: string | null; title?: string | null; files?: string[] }>("take_shared");
    if (files?.length) return hooks.files(files);
    if (!text) return;
    const url = findUrl(text);
    if (url) hooks.add(url, title?.trim() || text.replace(url, "").trim());
    else hooks.noLink();
  };
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) void receive();
  });
  window.addEventListener("focus", () => void receive());
  void receive();
}

export function paintBars(dark: boolean): void {
  if (!isAndroid()) return;
  // The computed color may be written in a form Android can't read.
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return;
  ctx.fillStyle = getComputedStyle(document.querySelector(".toolbar") ?? document.body).backgroundColor;
  ctx.fillRect(0, 0, 1, 1);
  const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
  const color = `#${[r, g, b].map((c) => c.toString(16).padStart(2, "0")).join("")}`;
  void native("set_bars", { color, dark }).catch(() => {});
}
