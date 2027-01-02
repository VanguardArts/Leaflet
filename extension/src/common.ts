import { t } from "./i18n";

export async function ask<T = any>(type: string, params: Record<string, unknown> = {}): Promise<T> {
  const r = await chrome.runtime.sendMessage({ type, ...params });
  if (!r) throw new Error(t("The extension did not answer. Try again."));
  if (r.error) throw new Error(t(r.error));
  return r.value as T;
}

export const $ = <T extends HTMLElement = HTMLElement>(id: string): T => document.getElementById(id) as T;

export function el<K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<HTMLElementTagNameMap[K]> = {}, ...children: (Node | string)[]): HTMLElementTagNameMap[K] {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...children);
  return e;
}

/** Access to the pages the user visits, which only some features need. */
export const SITES = { origins: ["https://*/*", "http://*/*"] };

/** Must run directly in a click or shortcut, or the browser refuses it. */
export function openPanel(windowId: number): Promise<void> {
  // Firefox has the first, Chromium the second.
  const api = chrome as unknown as { sidebarAction?: { open(): Promise<void> }; sidePanel: typeof chrome.sidePanel };
  return api.sidebarAction ? api.sidebarAction.open() : api.sidePanel.open({ windowId });
}

export const firefox = chrome.runtime.getURL("").startsWith("moz-");

export function browserName(): string {
  const ua = navigator.userAgent;
  const name = /Firefox\//.test(ua) ? "Firefox" : /Edg\//.test(ua) ? "Edge" : /OPR\//.test(ua) ? "Opera" : /Vivaldi/.test(ua) ? "Vivaldi" : "brave" in navigator ? "Brave" : "Chrome";
  const os = /Windows/.test(ua) ? "Windows" : /Mac OS/.test(ua) ? "macOS" : /Linux/.test(ua) ? "Linux" : "";
  return os ? t("{0} on {1}", name, os) : name;
}
