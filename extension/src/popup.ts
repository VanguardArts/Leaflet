import type { Info, Saved } from "./api";
import { HIGHLIGHT_COLORS } from "../../src/model";
import { $, ask, el, openPanel, SITES } from "./common";
import { initFind } from "./find";

interface Opened {
  connected: boolean;
  online: boolean;
  waiting: number;
  page: { title?: string; selection?: string; transcript?: boolean };
  info: Info;
  bookmark: Saved | null;
  suggest: { tags: string[]; folderId: string | null };
}

/** The same page is the popup and the side panel, which stays open. */
const panel = document.body.classList.contains("panel");

let tab: chrome.tabs.Tab;
let data: Opened;
let saved: Saved | null = null;
let folderId: string | null = null;
let folderTouched = false;

const message = (text: string, error = false) => {
  $("message").textContent = text;
  $("message").className = error ? "error" : "";
};

/** The popup closes when it is finished; the panel starts again. */
const finish = (after: number) => void setTimeout(() => (panel ? location.reload() : window.close()), after);

/** Run something, show what went wrong. */
async function run(job: () => Promise<void>): Promise<void> {
  try {
    await job();
  } catch (e) {
    message(e instanceof Error ? e.message : String(e), true);
  }
}

const tagsNow = () => $<HTMLInputElement>("tags").value.split(",").map((t) => t.trim().replace(/^#/, "")).filter(Boolean);

function drawSuggestions(): void {
  const input = $<HTMLInputElement>("tags");
  const typed = input.value.split(",").pop()!.trim().replace(/^#/, "").toLowerCase();
  const used = new Set(tagsNow().slice(0, typed ? -1 : undefined));
  const list = typed ? data.info.tags.filter((t) => t.toLowerCase().includes(typed) && t !== typed) : data.suggest.tags;
  $("tag-hints").replaceChildren(
    ...list.filter((t) => !used.has(t)).slice(0, 6).map((t) =>
      el("button", {
        type: "button",
        className: "chip",
        textContent: `#${t}`,
        onclick: () => {
          input.value = [...used, t].join(", ") + ", ";
          input.focus();
          drawSuggestions();
        },
      }),
    ),
  );
}

// ---- Collection picker: type to filter, arrows and Enter to choose ----

const folderLabel = (id: string | null) => data.info.collections.find((c) => c.id === id)?.label ?? "Unsorted";

function initFolders(): void {
  const input = $<HTMLInputElement>("folder");
  const box = $("folders");
  let shown: { id: string | null; label: string }[] = [];
  let at = 0;
  const close = () => {
    box.hidden = true;
    input.setAttribute("aria-expanded", "false");
    input.value = folderLabel(folderId);
  };
  const pick = (id: string | null) => {
    folderId = id;
    folderTouched = true;
    close();
  };
  const draw = () => {
    box.replaceChildren(
      ...shown.map((c, i) =>
        el("div", { className: i === at ? "option on" : "option", id: `opt-${i}`, role: "option", textContent: c.label, title: c.label, onmousedown: (e: Event) => (e.preventDefault(), pick(c.id)) }),
      ),
    );
    if (!shown.length) box.append(el("div", { className: "option none", textContent: "No collection with that name" }));
    input.setAttribute("aria-activedescendant", shown.length ? `opt-${at}` : "");
    box.querySelector(".on")?.scrollIntoView({ block: "nearest" });
  };
  const filter = (q: string) => {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    shown = [{ id: null, label: "Unsorted" }, ...data.info.collections].filter((c) => words.every((w) => c.label.toLowerCase().includes(w))).slice(0, 100);
    at = 0;
    box.hidden = false;
    input.setAttribute("aria-expanded", "true");
    draw();
  };
  input.addEventListener("focus", () => (input.select(), filter("")));
  input.addEventListener("input", () => filter(input.value));
  input.addEventListener("blur", close);
  input.addEventListener("keydown", (e) => {
    if (box.hidden) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      at = (at + (e.key === "ArrowDown" ? 1 : -1) + shown.length) % Math.max(shown.length, 1);
      draw();
    } else if (e.key === "Enter" && shown[at]) pick(shown[at].id);
    else if (e.key === "Escape") close();
    else return;
    e.preventDefault();
  });
  close();
}

// ---- Highlights ----

function drawHighlights(): void {
  const list = saved?.highlights ?? [];
  $("highlights").replaceChildren(
    ...list.map((x) => {
      const edit = (method: string, params: object) =>
        run(async () => {
          const out = await ask("editHighlight", { tab, method, params: { id: saved!.id, highlightId: x.id, ...params } });
          if (out.result) saved = out.result.bookmark;
          drawHighlights();
        });
      return el(
        "div",
        { className: `hl edge-${x.color}` },
        el("q", { textContent: x.text }),
        el(
          "div",
          { className: "hl-tools" },
          ...HIGHLIGHT_COLORS.map((c) => el("button", { type: "button", className: `dot ${c}${c === x.color ? " on" : ""}`, title: c, ariaLabel: `Color ${c}`, onclick: () => void edit("updateHighlight", { color: c }) })),
          el("button", { type: "button", className: "link", textContent: "Delete", onclick: () => void edit("removeHighlight", {}) }),
        ),
      );
    }),
  );
}

function fill(): void {
  saved = data.bookmark;
  folderId = saved ? saved.folderId : data.suggest.folderId;
  $<HTMLInputElement>("title").value = saved?.title ?? data.page.title ?? tab.title ?? "";
  $<HTMLInputElement>("tags").value = saved?.tags.join(", ") ?? "";
  $<HTMLTextAreaElement>("note").value = saved?.note ?? "";
  $<HTMLInputElement>("favorite").checked = !!saved?.favorite;
  $("heading").textContent = saved ? "Saved in Leaflet" : "Save to Leaflet";
  $("save").textContent = saved ? "Update" : "Save";
  $("remove").hidden = !saved;
  $("highlight").hidden = !data.page.selection?.trim();
  if (data.page.transcript) $("transcript").textContent = "The transcript on this page is saved too.";
  else if (/^https:\/\/(www\.)?youtube\.com\/watch/.test(tab.url ?? "")) $("transcript").textContent = "To search what is said in this video, open Show transcript in its description before you save.";
  if (!data.online) message("Leaflet is closed. What you save here waits until you open it.");
  drawSuggestions();
  drawHighlights();
}

async function save(): Promise<void> {
  const button = $<HTMLButtonElement>("save");
  button.disabled = true;
  try {
    const out = await ask("save", {
      tab,
      params: {
        id: saved?.id,
        title: $<HTMLInputElement>("title").value,
        tags: tagsNow(),
        note: $<HTMLTextAreaElement>("note").value,
        favorite: $<HTMLInputElement>("favorite").checked,
        // When Leaflet is closed we cannot know where an older copy lives.
        ...(data.online || folderTouched ? { folderId } : {}),
      },
    });
    message(out.queued ? "Saved. It moves to Leaflet when you open the app." : "Saved");
    finish(out.queued ? 1600 : 700);
  } finally {
    button.disabled = false;
  }
}

/** Show the page of the tab in front, unless the user is writing something. */
function followTab(): void {
  let changed = false;
  $("form").addEventListener("input", () => (changed = true));
  const check = async () => {
    const [now] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!now || (now.id === tab.id && now.url === tab.url)) return;
    if (changed) message("This form is still for the page you were on before.");
    else location.reload();
  };
  chrome.tabs.onActivated.addListener(() => void check());
  chrome.tabs.onUpdated.addListener((_id, c) => {
    if (c.status === "complete") void check();
  });
}

void run(async () => {
  [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  $("settings").onclick = () => (void chrome.runtime.openOptionsPage(), panel || window.close());
  $("open-panel").hidden = panel;
  $("open-panel").onclick = () => void openPanel(tab.windowId).then(() => window.close(), (e) => message(String(e?.message ?? e), true));
  if (panel) followTab();
  data = await ask<Opened>("open", { tab });
  $("loading").hidden = true;
  if (!data.connected) {
    $("connect").hidden = false;
    $("connect-button").onclick = () => (void chrome.runtime.openOptionsPage(), panel || window.close());
    return;
  }
  $("more").hidden = false;
  if (panel) initFind();
  $("all-tabs").onclick = () =>
    void run(async () => {
      if (!(await chrome.permissions.request({ permissions: ["tabs"] }))) return;
      const out = await ask("saveTabs", { collection: `Tabs from ${new Date().toLocaleDateString()}` });
      message(out.queued ? "Tabs saved. They move to Leaflet when you open the app." : out.result.saved ? `Saved ${out.result.saved} tabs` : "Every open tab is already saved");
    });
  if (panel && !(await chrome.permissions.contains(SITES))) {
    $("access").hidden = false;
    $("access-button").onclick = () => void chrome.permissions.request(SITES).then((ok) => ok && location.reload());
    return;
  }
  if (!/^https?:/i.test(tab.url ?? "")) return message("This page belongs to the browser and can't be saved.");
  $("form").hidden = false;
  fill();
  initFolders();
  $("tags").addEventListener("input", drawSuggestions);
  $("form").addEventListener("submit", (e) => (e.preventDefault(), void run(save)));
  $("form").addEventListener("keydown", (e) => {
    if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) void run(save);
  });
  $("remove").onclick = () =>
    void run(async () => {
      await ask("remove", { tab, id: saved!.id });
      message("Moved to the trash in Leaflet");
      finish(900);
    });
  $("highlight").onclick = () =>
    void run(async () => {
      const out = await ask("highlight", { tab });
      if (out.result) {
        data.bookmark = out.result.bookmark;
        fill();
      }
      message(out.queued ? "Highlight saved. It moves to Leaflet when you open the app." : "Highlight saved");
    });
  if (!panel) $<HTMLInputElement>("title").focus();
});
