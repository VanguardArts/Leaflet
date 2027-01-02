// Leaflet — small UI primitives: element builder, toasts, modals, menus.

import { ICON_X } from "./icons";
import { language, locale, tr } from "./i18n";
import { fold } from "./search";

export function esc(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/** Wrap occurrences of any of `terms` in <mark>. Input is plain text. */
export function highlight(text: string, terms: string[]): string {
  const ts = terms.filter(Boolean).map(fold);
  if (!ts.length) return esc(text);
  const lower = fold(text);
  const marks: [number, number][] = [];
  for (const t of ts) {
    let i = 0;
    while ((i = lower.indexOf(t, i)) !== -1) {
      marks.push([i, i + t.length]);
      i += t.length;
    }
  }
  if (!marks.length) return esc(text);
  marks.sort((a, b) => a[0] - b[0]);
  let out = "";
  let pos = 0;
  for (const [s, e] of marks) {
    if (e <= pos) continue;
    const start = Math.max(s, pos);
    out += esc(text.slice(pos, start)) + `<mark>${esc(text.slice(start, e))}</mark>`;
    pos = e;
  }
  return out + esc(text.slice(pos));
}

type Attrs = Record<string, string | number | boolean | undefined | null | ((e: any) => void)>;

/** Tiny hyperscript: h("button.btn.primary", {onclick}, "Label"). */
export function h<K extends keyof HTMLElementTagNameMap>(
  sel: K | `${K}.${string}` | `${K}#${string}`,
  attrs: Attrs = {},
  ...children: (Node | string | null | undefined | false)[]
): HTMLElementTagNameMap[K] {
  const [tagAndId, ...classes] = sel.split(".");
  const [tag, id] = tagAndId.split("#");
  const el = document.createElement(tag as K);
  if (id) el.id = id;
  if (classes.length) el.className = classes.join(" ");
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith("on") && typeof v === "function") el.addEventListener(k.slice(2), v as EventListener);
    else if (k === "html") el.innerHTML = String(v);
    else if (k === "class") el.className += (el.className ? " " : "") + v;
    else if (k in el && k !== "list" && typeof v !== "boolean") (el as any)[k] = v;
    else el.setAttribute(k, v === true ? "" : String(v));
  }
  for (const c of children) if (c !== null && c !== undefined && c !== false) el.append(c);
  return el;
}

// ---------------------------------------------------------------------------
// Dates
// ---------------------------------------------------------------------------

export function formatDate(secs?: number): string {
  if (!secs) return "—";
  return new Date(secs * 1000).toLocaleDateString(locale(), { year: "numeric", month: "short", day: "numeric" });
}

export function formatDateTime(secs?: number): string {
  if (!secs) return "—";
  return new Date(secs * 1000).toLocaleString(locale(), { dateStyle: "medium", timeStyle: "short" });
}

export function relativeTime(secs?: number): string {
  if (!secs) return "";
  const diff = Date.now() / 1000 - secs;
  if (diff < 60) return tr("just now");
  const units: [number, Intl.RelativeTimeFormatUnit][] = [
    [60, "minute"],
    [3600, "hour"],
    [86400, "day"],
    [604800, "week"],
    [2629800, "month"],
    [31557600, "year"],
  ];
  let unit = units[0];
  for (const u of units) if (diff >= u[0]) unit = u;
  const n = Math.floor(diff / unit[0]);
  return new Intl.RelativeTimeFormat(language()).format(-n, unit[1]);
}

// ---------------------------------------------------------------------------
// Toasts
// ---------------------------------------------------------------------------

export function toast(message: string, action?: { label: string; run: () => void }, ms?: number): void {
  showToast(message, action, ms);
}

/** Like `toast`, but returns a function that takes the message away. */
export function showToast(message: string, action?: { label: string; run: () => void }, ms = 4500): () => void {
  let host = document.querySelector<HTMLElement>(".toasts");
  if (!host) {
    host = h("div.toasts", { role: "status", "aria-live": "polite" });
    document.body.appendChild(host);
  }
  const t = h("div.toast", {}, h("span", {}, message));
  if (action) {
    t.append(
      h("button.toast-action", {
        type: "button",
        textContent: action.label,
        onclick: () => {
          action.run();
          t.remove();
        },
      }),
    );
  }
  host.appendChild(t);
  window.setTimeout(() => t.classList.add("leaving"), ms);
  window.setTimeout(() => t.remove(), ms + 300);
  return () => t.remove();
}

// ---------------------------------------------------------------------------
// Modals
// ---------------------------------------------------------------------------

export interface ModalHandle {
  root: HTMLElement;
  body: HTMLElement;
  footer: HTMLElement;
  close: () => void;
}

/** Open a modal dialog. Esc / backdrop click close it (calls onClose). */
const openModals: HTMLElement[] = [];

export function openModal(title: string, opts: { wide?: boolean; onClose?: () => void; className?: string } = {}): ModalHandle {
  const backdrop = h("div.modal-backdrop", { role: "dialog", "aria-modal": "true", "aria-label": title });
  const card = h("div.modal", { class: [opts.wide ? "wide" : "", opts.className ?? ""].filter(Boolean).join(" ") || undefined });
  const body = h("div.modal-body");
  const footer = h("div.modal-footer");
  const closeBtn = h("button.icon-only", { type: "button", title: tr("Close"), "aria-label": tr("Close"), html: ICON_X });
  card.append(h("div.modal-header", {}, h("h2", { textContent: title }), closeBtn), body, footer);
  backdrop.appendChild(card);
  const previouslyFocused = document.activeElement as HTMLElement | null;
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    document.removeEventListener("keydown", onKey, true);
    backdrop.remove();
    openModals.splice(openModals.indexOf(backdrop), 1);
    previouslyFocused?.focus?.();
    opts.onClose?.();
  };
  const onKey = (e: KeyboardEvent) => {
    // Only the window in front reacts.
    if (e.key === "Escape" && openModals[openModals.length - 1] === backdrop) {
      e.stopImmediatePropagation();
      e.preventDefault();
      close();
    }
  };
  document.addEventListener("keydown", onKey, true);
  closeBtn.addEventListener("click", close);
  backdrop.addEventListener("mousedown", (e) => {
    if (e.target === backdrop) close();
  });
  document.body.appendChild(backdrop);
  openModals.push(backdrop);
  return { root: card, body, footer, close };
}

export function confirmDialog(
  title: string,
  message: string,
  opts: { confirm?: string; danger?: boolean } = {},
): Promise<boolean> {
  return new Promise((resolve) => {
    let result = false;
    const m = openModal(title, { onClose: () => resolve(result) });
    m.body.append(h("p", { textContent: message }));
    const ok = h("button.btn", {
      type: "button",
      class: opts.danger ? "danger" : "primary",
      textContent: opts.confirm ?? tr("OK"),
      onclick: () => {
        result = true;
        m.close();
      },
    });
    m.footer.append(h("button.btn.secondary", { type: "button", textContent: tr("Cancel"), onclick: () => m.close() }), ok);
    ok.focus();
  });
}

export function promptDialog(
  title: string,
  label: string,
  value = "",
  opts: { confirm?: string; placeholder?: string; suggestions?: string[] } = {},
): Promise<string | null> {
  return new Promise((resolve) => {
    let result: string | null = null;
    const m = openModal(title, { onClose: () => resolve(result) });
    const listId = `dl-${Math.random().toString(36).slice(2)}`;
    const input = h("input", { type: "text", value, placeholder: opts.placeholder ?? "", spellcheck: false });
    if (opts.suggestions?.length) {
      input.setAttribute("list", listId);
      m.body.append(h("datalist", { id: listId }, ...opts.suggestions.map((s) => h("option", { value: s }))));
    }
    const form = h("form.stack", {}, h("label.field", {}, h("span.field-label", { textContent: label }), input));
    const submit = () => {
      result = input.value.trim();
      m.close();
    };
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      submit();
    });
    m.body.append(form);
    m.footer.append(
      h("button.btn.secondary", { type: "button", textContent: tr("Cancel"), onclick: () => m.close() }),
      h("button.btn.primary", { type: "button", textContent: opts.confirm ?? tr("OK"), onclick: submit }),
    );
    input.focus();
    input.select();
  });
}

// ---------------------------------------------------------------------------
// Context menus / dropdowns
// ---------------------------------------------------------------------------

export interface MenuItem {
  label: string;
  icon?: string;
  hint?: string;
  /** Like a hint, and shown on phones too. */
  count?: number;
  danger?: boolean;
  disabled?: boolean;
  checked?: boolean;
  run?: () => void;
}
export type MenuEntry = MenuItem | "separator" | { heading: string };

let openMenuEl: HTMLElement | null = null;

export function closeMenu(): void {
  openMenuEl?.remove();
  openMenuEl = null;
}

/** Show a menu at viewport coordinates (clamped on-screen). */
export function showMenu(entries: MenuEntry[], x: number, y: number): void {
  closeMenu();
  const menu = h("div.menu", { role: "menu" });
  for (const e of entries) {
    if (e === "separator") menu.append(h("div.menu-sep"));
    else if ("heading" in e) menu.append(h("div.menu-heading", { textContent: e.heading }));
    else {
      const btn = h(
        "button.menu-item",
        {
          type: "button",
          role: "menuitem",
          disabled: e.disabled,
          class: [e.danger ? "danger" : "", e.checked ? "checked" : ""].filter(Boolean).join(" ") || undefined,
          onclick: () => {
            closeMenu();
            e.run?.();
          },
        },
        h("span.menu-icon", { html: e.checked ? "✓" : e.icon ?? "" }),
        h("span.menu-label", { textContent: e.label }),
        e.hint ? h("span.menu-hint", { textContent: e.hint }) : null,
        e.count ? h("span.menu-count", { textContent: e.count.toLocaleString(locale()) }) : null,
      );
      menu.append(btn);
    }
  }
  document.body.appendChild(menu);
  const r = menu.getBoundingClientRect();
  menu.style.left = `${Math.max(4, Math.min(x, window.innerWidth - r.width - 8))}px`;
  menu.style.top = `${Math.max(4, Math.min(y, window.innerHeight - r.height - 8))}px`;
  openMenuEl = menu;
  (menu.querySelector("button:not([disabled])") as HTMLElement | null)?.focus();
}

/** Show a menu anchored below an element. */
export function showMenuAt(anchor: HTMLElement, entries: MenuEntry[]): void {
  const r = anchor.getBoundingClientRect();
  showMenu(entries, r.left, r.bottom + 4);
}

if (typeof document !== "undefined") {
  document.addEventListener("mousedown", (e) => {
    if (openMenuEl && !(e.target as HTMLElement).closest(".menu")) closeMenu();
  });
  document.addEventListener(
    "keydown",
    (e) => {
      if (!openMenuEl) return;
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopImmediatePropagation(); // a window behind the menu stays open
        closeMenu();
      } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        e.stopPropagation();
        const items = Array.from(openMenuEl.querySelectorAll<HTMLButtonElement>("button:not([disabled])"));
        const i = items.indexOf(document.activeElement as HTMLButtonElement);
        const next = e.key === "ArrowDown" ? (i + 1) % items.length : (i - 1 + items.length) % items.length;
        items[next]?.focus();
      }
    },
    true,
  );
  window.addEventListener("blur", closeMenu);
  // The keyboard of a phone changes the height when a menu takes the focus.
  let width = window.innerWidth;
  window.addEventListener("resize", () => {
    if (window.innerWidth !== width) closeMenu();
    width = window.innerWidth;
  });
}
