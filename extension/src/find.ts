// Leaflet extension — the side panel's list of bookmarks.

import type { Saved } from "./api";
import { $, ask, el } from "./common";
import { t } from "./i18n";

const host = (url: string) => {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
};

const card = (b: Saved) =>
  el(
    "a",
    { className: "result", href: /^https?:/i.test(b.url) ? b.url : "", target: "_blank", rel: "noopener", title: b.url },
    el("strong", { textContent: (b.favorite ? "★ " : "") + b.title }),
    el("span", { className: "muted", textContent: [host(b.url), ...b.tags.slice(0, 5).map((x) => `#${x}`)].filter(Boolean).join("  ") }),
  );

export function initFind(): void {
  const input = $<HTMLInputElement>("query");
  let turn = 0;
  const search = async () => {
    const mine = ++turn;
    let shown: (Node | string)[];
    try {
      const found = (await ask<Saved[]>("find", { query: input.value.trim() })).filter((b) => /^https?:/i.test(b.url));
      shown = found.length ? found.map(card) : [el("p", { className: "muted", textContent: input.value.trim() ? t("Nothing found") : t("No bookmarks yet") })];
    } catch (e) {
      shown = [el("p", { className: "error", textContent: (e as Error).message })];
    }
    if (mine === turn) $("results").replaceChildren(...shown);
  };
  let timer: number | undefined;
  input.addEventListener("input", () => {
    clearTimeout(timer);
    timer = setTimeout(search, 200) as unknown as number;
  });
  const show = (find: boolean) => {
    // Kept while the panel follows the browser from page to page.
    sessionStorage.setItem("find", find ? "1" : "");
    $("find").hidden = !find;
    $("this-page").hidden = find;
    $("view-find").ariaSelected = String(find);
    $("view-page").ariaSelected = String(!find);
    if (find) void search();
  };
  input.value = sessionStorage.getItem("query") ?? "";
  input.addEventListener("input", () => sessionStorage.setItem("query", input.value));
  $("view-find").onclick = () => (show(true), input.focus());
  $("view-page").onclick = () => show(false);
  $("views").hidden = false;
  show(!!sessionStorage.getItem("find"));
}
