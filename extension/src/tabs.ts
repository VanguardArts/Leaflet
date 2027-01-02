// Leaflet extension — choosing which open tabs to save.

import { $, ask, el } from "./common";
import { t } from "./i18n";

/** The day where the user is, such as 2026-01-31, which also sorts well as a tag. */
const today = (): string => {
  const d = new Date();
  return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
};

export function initTabs(run: (job: () => Promise<void>) => Promise<void>, message: (text: string) => void): void {
  let boxes: { box: HTMLInputElement; url: string; title: string }[] = [];
  const all = $<HTMLInputElement>("tabs-all");
  const save = $<HTMLButtonElement>("tabs-save");
  const count = () => {
    const n = boxes.filter((x) => x.box.checked).length;
    save.textContent = t("Save tabs: {0}", n);
    save.disabled = !n;
    all.checked = n > 0 && n === boxes.length;
    all.indeterminate = n > 0 && n < boxes.length;
  };
  const close = () => {
    $("tabs").hidden = true;
    $("this-page").hidden = false;
  };
  $("all-tabs").onclick = () =>
    void run(async () => {
      if (!(await chrome.permissions.request({ permissions: ["tabs"] }))) return;
      const open = (await chrome.tabs.query({ currentWindow: true })).filter((x) => /^https?:/i.test(x.url ?? ""));
      if (!open.length) return message(t("No tab in this window can be saved."));
      // Tabs selected in the browser are the ones that were meant.
      const chosen = open.filter((x) => x.highlighted).length > 1;
      boxes = open.map((x) => ({ box: el("input", { type: "checkbox", checked: !chosen || x.highlighted, onchange: count }), url: x.url!, title: x.title ?? x.url! }));
      $("tab-list").replaceChildren(...boxes.map((x) => el("label", { className: "check", title: x.url }, x.box, el("span", { textContent: x.title }))));
      $<HTMLInputElement>("tabs-name").value = t("Tabs from {0}", new Date().toLocaleDateString());
      $("this-page").hidden = true;
      $("tabs").hidden = false;
      count();
    });
  all.onchange = () => {
    for (const x of boxes) x.box.checked = all.checked;
    count();
  };
  $("tabs-today").onclick = () => {
    const input = $<HTMLInputElement>("tabs-tags");
    const tags = input.value.split(",").map((x) => x.trim()).filter(Boolean);
    if (!tags.includes(today())) input.value = [...tags, today()].join(", ");
  };
  $("tabs-back").onclick = close;
  $("tabs").addEventListener("submit", (e) => {
    e.preventDefault();
    void run(async () => {
      close();
      const out = await ask("saveTabs", {
        collection: $<HTMLInputElement>("tabs-name").value.trim(),
        tags: $<HTMLInputElement>("tabs-tags").value.split(",").map((x) => x.trim().replace(/^#/, "")).filter(Boolean),
        items: boxes.filter((x) => x.box.checked).map(({ url, title }) => ({ url, title })),
      });
      message(out.queued ? t("Tabs saved. They move to Leaflet when you open the app.") : out.result.saved ? t("Tabs saved: {0}", out.result.saved) : t("These tabs are already saved"));
    });
  });
}
