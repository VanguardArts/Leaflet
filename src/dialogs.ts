// Leaflet — dialogs: add bookmark, move, export, settings, command palette,
// keyboard shortcuts and search help.

import { backupFolderSettings, extensionSettings, syncSettings, tokenSettings } from "./connect-ui";
import { pruneStorage } from "./pages";
import { suggestFor } from "./suggest";
import { updateSettings } from "./updates-ui";
import type { Node } from "./model";
import { parseTags, tagCounts, walk } from "./model";
import { dataDir, fetchMeta, isAndroid, isTauri, listBackups, readBackup } from "./backend";
import { EXPORT_FORMATS, parseJson, type ExportFormat } from "./formats";
import { addBookmark, findDuplicatesOf, replaceLibrary, saveSettings, state, notify } from "./store";
import { exportLibrary } from "./actions";
import { ICON_FOLDER, ICON_SEARCH } from "./icons";
import { esc, h, openModal, toast } from "./ui";
import { domainOf, isWebUrl, withScheme } from "./urls";

// ---------------------------------------------------------------------------
// Collection picker <select>
// ---------------------------------------------------------------------------

/** Flat list of all collections with their display path. */
export function folderOptions(): { id: string; label: string; depth: number }[] {
  const out: { id: string; label: string; depth: number }[] = [];
  walk(state.lib.forest, (n, path) => {
    if (n.type === "folder") out.push({ id: n.id, label: [...path.map((p) => p.title), n.title].join(" / "), depth: path.length });
  });
  return out;
}

export function folderSelect(selected: string | null): HTMLSelectElement {
  const sel = h("select", { name: "folder" });
  sel.append(h("option", { value: "", textContent: "Unsorted" }));
  walk(state.lib.forest, (n, path) => {
    if (n.type !== "folder") return;
    sel.append(h("option", { value: n.id, textContent: `${" ".repeat(path.length)}${n.title}` }));
  });
  sel.value = selected ?? "";
  return sel;
}

function tagDatalist(id: string): HTMLDataListElement {
  return h("datalist", { id }, ...[...tagCounts(state.lib.forest).keys()].map((t) => h("option", { value: t })));
}

// ---------------------------------------------------------------------------
// Add bookmark
// ---------------------------------------------------------------------------

export function addBookmarkDialog(folderId: string | null, onAdded: (n: Node) => void, initialUrl = "", initialTitle = ""): void {
  const m = openModal("Add bookmark", { wide: true });
  const url = h("input", { type: "url", placeholder: "https://example.com", value: initialUrl, spellcheck: false, autocomplete: "off" });
  const title = h("input", { type: "text", placeholder: "Title (fetched automatically)", value: initialTitle, spellcheck: false });
  const note = h("textarea", { rows: 3, placeholder: "Note (optional)" });
  const tags = h("input", { type: "text", placeholder: "comma, separated, tags", spellcheck: false, list: "add-tags-dl" });
  const folder = folderSelect(folderId);
  const fav = h("input", { type: "checkbox" });
  const status = h("div.add-status.muted");
  const preview = h("div.add-preview", { hidden: true });
  const hints = h("div.suggestions", { hidden: true });
  let folderTouched = false;
  folder.addEventListener("change", () => (folderTouched = true));
  const suggest = () => {
    const v = withScheme(url.value.trim());
    if (!isWebUrl(v)) return void (hints.hidden = true);
    const s = suggestFor(state.lib, v, title.value);
    const current = parseTags(tags.value);
    const chips = s.tags
      .filter((t) => !current.includes(t))
      .map((t) => h("button.chip", { type: "button", textContent: `+ #${t}`, onclick: () => ((tags.value = [...parseTags(tags.value), t].join(", ")), suggest()) }));
    // Only fill in a collection the user has not chosen themselves.
    if (s.folderId && !folderTouched && !folderId) folder.value = s.folderId;
    hints.replaceChildren(...chips);
    hints.hidden = !chips.length;
  };
  let titleTouched = false;
  let meta: { excerpt?: string; cover?: string; icon?: string } = {};
  let fetchSeq = 0;
  title.addEventListener("input", () => (titleTouched = true));

  const checkDupes = () => {
    const v = url.value.trim();
    const dupes = v ? findDuplicatesOf(withScheme(v)) : [];
    if (dupes.length) {
      const where = dupes[0].path.map((p) => p.title).join(" / ") || "Unsorted";
      status.innerHTML = `<span class="warn">Already saved</span> in <strong>${esc(where)}</strong>${dupes.length > 1 ? ` (+${dupes.length - 1} more)` : ""}.`;
    } else status.textContent = "";
  };

  let debounce: number | undefined;
  const scheduleFetch = () => {
    checkDupes();
    suggest();
    window.clearTimeout(debounce);
    const v = withScheme(url.value.trim());
    if (!state.settings.autoFetch || !isTauri() || !isWebUrl(v)) return;
    debounce = window.setTimeout(async () => {
      const seq = ++fetchSeq;
      preview.hidden = false;
      preview.innerHTML = `<div class="muted">Fetching page details…</div>`;
      try {
        const data = await fetchMeta(v);
        if (seq !== fetchSeq) return;
        meta = { excerpt: data.description, cover: data.cover, icon: data.icon };
        if (data.title && !titleTouched) title.value = data.title;
        suggest();
        preview.replaceChildren();
        if (data.cover && state.settings.remoteImages) preview.append(h("img.add-cover", { src: data.cover, alt: "" }));
        preview.append(
          h(
            "div.add-preview-text",
            {},
            h("strong", { textContent: data.title ?? domainOf(v) }),
            data.description ? h("p.muted", { textContent: data.description }) : null,
          ),
        );
      } catch {
        if (seq === fetchSeq) preview.innerHTML = `<div class="muted">Couldn't fetch details — you can still save it.</div>`;
      }
    }, 450);
  };
  url.addEventListener("input", scheduleFetch);

  const field = (label: string, control: HTMLElement) => h("label.field", {}, h("span.field-label", { textContent: label }), control);
  const form = h(
    "form.stack",
    {},
    field("URL", url),
    preview,
    status,
    field("Title", title),
    h("div.grid-2", {}, field("Collection", folder), field("Tags", tags)),
    hints,
    field("Note", note),
    h("label.check", {}, fav, h("span", { textContent: "Add to favorites" })),
    tagDatalist("add-tags-dl"),
  );
  const submit = () => {
    const u = withScheme(url.value.trim());
    if (!u) {
      url.focus();
      return;
    }
    const n = addBookmark(folder.value || null, {
      url: u,
      title: title.value.trim() || u,
      note: note.value.trim(),
      tags: parseTags(tags.value),
      favorite: fav.checked,
      ...meta,
    });
    m.close();
    onAdded(n);
  };
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    submit();
  });
  form.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      submit();
    }
  });
  m.body.append(form);
  m.footer.append(
    h("span.muted.footer-hint.add-hint", { textContent: "Ctrl+Enter to save" }),
    h("button.btn.secondary", { type: "button", textContent: "Cancel", onclick: () => m.close() }),
    h("button.btn.primary", { type: "button", textContent: "Save bookmark", onclick: submit }),
  );
  // A shared link is ready to save: don't cover it with a keyboard.
  if (!initialUrl || !isAndroid()) url.focus();
  if (initialUrl) scheduleFetch();
}

// ---------------------------------------------------------------------------
// Move to collection
// ---------------------------------------------------------------------------

export function moveDialog(count: number, onPick: (folderId: string | null) => void): void {
  pickCollection(`Move ${count} item${count === 1 ? "" : "s"}`, [{ id: "", label: "Unsorted", depth: 0 }, ...folderOptions()], onPick);
}

export function mergeDialog(node: Node, onPick: (folderId: string) => void): void {
  const inside = new Set([node.id]);
  walk(node.children, (n) => void inside.add(n.id));
  const options = folderOptions().filter((o) => !inside.has(o.id));
  if (!options.length) return toast("There is no other collection to merge it into.");
  pickCollection(`Merge “${node.title}” into…`, options, (id) => id && onPick(id));
}

function pickCollection(title: string, options: { id: string; label: string; depth: number }[], onPick: (folderId: string | null) => void): void {
  const m = openModal(title);
  const filter = h("input", { type: "text", placeholder: "Find a collection…", spellcheck: false });
  const list = h("div.pick-list", { role: "listbox" });
  let active = 0;
  let shown = options;
  const render = () => {
    const q = filter.value.trim().toLowerCase();
    shown = q ? options.filter((o) => o.label.toLowerCase().includes(q)) : options;
    active = Math.min(active, Math.max(0, shown.length - 1));
    list.replaceChildren(
      ...shown.map((o, i) =>
        h(
          "button.pick-item",
          {
            type: "button",
            class: i === active ? "active" : undefined,
            onclick: () => choose(o.id),
          },
          h("span.pick-icon", { html: ICON_FOLDER }),
          h("span", { textContent: q ? o.label : o.label.split(" / ").pop()!, style: q ? "" : `padding-left:${o.depth * 14}px` }),
        ),
      ),
    );
    list.querySelector(".active")?.scrollIntoView({ block: "nearest" });
  };
  const choose = (id: string) => {
    m.close();
    onPick(id || null);
  };
  filter.addEventListener("input", () => {
    active = 0;
    render();
  });
  filter.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      active = (active + (e.key === "ArrowDown" ? 1 : -1) + shown.length) % Math.max(shown.length, 1);
      render();
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (shown[active]) choose(shown[active].id);
    }
  });
  m.body.append(filter, list);
  render();
  filter.focus();
}

// ---------------------------------------------------------------------------
// Export
// ---------------------------------------------------------------------------

export function exportDialog(folderId: string | null = null, folderTitle?: string, ids?: string[]): void {
  const m = openModal(ids ? `Export ${ids.length} bookmark${ids.length === 1 ? "" : "s"}` : folderTitle ? `Export “${folderTitle}”` : "Export library");
  let format: ExportFormat = "html";
  const notes = h("input", { type: "checkbox" });
  const notesRow = h("label.check", { hidden: true }, notes, h("span", { textContent: "Include my notes and highlights" }));
  const list = h("div.radio-list");
  for (const f of EXPORT_FORMATS) {
    if ((folderId || ids) && f.id === "json") continue;
    const input = h("input", { type: "radio", name: "fmt", value: f.id, checked: f.id === format });
    input.addEventListener("change", () => {
      format = f.id;
      notesRow.hidden = format !== "page" && format !== "rss";
    });
    list.append(h("label.check", {}, input, h("span", { textContent: f.label })));
  }
  m.body.append(list, notesRow);
  m.footer.append(
    h("button.btn.secondary", { type: "button", textContent: "Cancel", onclick: () => m.close() }),
    h("button.btn.primary", {
      type: "button",
      textContent: "Export",
      onclick: async () => {
        m.close();
        await exportLibrary(format, folderId, notes.checked, ids);
      },
    }),
  );
}

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------

export interface AppearanceHooks {
  theme: () => "light" | "dark";
  setTheme: (t: "light" | "dark") => void;
  accents: { id: string; label: string; color: string }[];
  accent: () => string;
  setAccent: (id: string) => void;
}

export async function settingsDialog(appearance: AppearanceHooks): Promise<void> {
  const updates = updateSettings();
  const m = openModal("Settings", { wide: true, onClose: updates.dispose });
  const s = state.settings;
  const toggle = (label: string, desc: string, key: "remoteImages" | "autoFetch" | "autoSyncFile" | "confirmFolderDelete" | "autoArchive" | "autoExact") => {
    const input = h("input", { type: "checkbox", checked: s[key] });
    input.addEventListener("change", () => {
      s[key] = input.checked;
      saveSettings();
      notify();
    });
    return h("label.setting", {}, input, h("span", {}, h("strong", { textContent: label }), h("small.muted", { textContent: desc })));
  };

  // Appearance
  const themeSel = h("select", {}, h("option", { value: "dark", textContent: "Dark" }), h("option", { value: "light", textContent: "Light" }));
  themeSel.value = appearance.theme();
  themeSel.addEventListener("change", () => appearance.setTheme(themeSel.value as "light" | "dark"));
  const swatches = h("div.palette-grid");
  const drawSwatches = () => {
    swatches.replaceChildren(
      ...appearance.accents.map((a) => {
        const b = h("button.swatch", { type: "button", title: a.label, "aria-label": a.label, class: a.id === appearance.accent() ? "active" : undefined });
        b.style.setProperty("--c", a.color);
        b.addEventListener("click", () => {
          appearance.setAccent(a.id);
          drawSwatches();
        });
        return b;
      }),
    );
  };
  drawSwatches();

  const trashDays = h("select", {}, ...[7, 30, 90, 365, 0].map((d) => h("option", { value: String(d), textContent: d ? `${d} days` : "Never" })));
  trashDays.value = String(s.trashDays);
  trashDays.addEventListener("change", () => {
    s.trashDays = Number(trashDays.value);
    saveSettings();
  });

  m.body.append(
    h("h3.settings-h", { textContent: "Appearance" }),
    h("div.grid-2", {}, h("label.field", {}, h("span.field-label", { textContent: "Theme" }), themeSel), h("div.field", {}, h("span.field-label", { textContent: "Accent" }), swatches)),
    h("h3.settings-h", { textContent: "Privacy & network" }),
    toggle("Show favicons & cover images", "Loads images directly from each bookmarked site. Turn off for a fully offline UI.", "remoteImages"),
    toggle("Fetch page details when adding", "Grabs the title, description and preview image of new links.", "autoFetch"),
    toggle("Save a readable copy of new bookmarks", "Keeps the page readable and searchable on this device even if the site disappears.", "autoArchive"),
    toggle("Also keep an exact copy", "Keeps the page's own layout, images and fonts. Often 1 to 20 MB for each page.", "autoExact"),
    h("h3.settings-h", { textContent: "Library" }),
    ...(isAndroid() ? [] : [toggle("Keep the linked bookmarks file in sync", "When a Netscape HTML file is linked (File → Open & link), write every change back to it.", "autoSyncFile")]),
    toggle("Confirm before deleting a collection", "Deleted items always go to the trash first.", "confirmFolderDelete"),
    h("label.field.inline", {}, h("span.field-label", { textContent: "Empty trash items older than" }), trashDays),
    ...extensionSettings(),
    ...tokenSettings(),
    ...syncSettings(),
    ...updates.nodes,
  );

  if (state.linkedFile) {
    m.body.append(h("p.muted", { textContent: `Linked file: ${state.linkedFile}` }));
  }

  if (isTauri()) {
    const dir = await dataDir();
    const backups = (await listBackups().catch(() => [])).reverse();
    const sel = h("select", {}, ...backups.map((b) => h("option", { value: b, textContent: b.replace(/^library-|\.json$/g, "") })));
    const restore = h("button.btn.secondary", {
      type: "button",
      textContent: "Restore…",
      disabled: !backups.length,
      onclick: async () => {
        const text = await readBackup(sel.value);
        const lib = parseJson(text);
        if (!lib) return toast("That backup couldn't be read.");
        replaceLibrary(lib, `Restore backup ${sel.value}`);
        m.close();
        toast("Backup restored — Undo is available if this wasn't what you wanted.");
      },
    });
    m.body.append(
      h("h3.settings-h", { textContent: "Backups" }),
      h("p.muted", { textContent: `Leaflet keeps a daily snapshot of your library (last 14 days)${dir && !isAndroid() ? ` in ${dir}` : ""}.` }),
      backups.length ? h("div.row-inline", {}, sel, restore) : h("p.muted", { textContent: "No backups yet." }),
      ...backupFolderSettings(),
      h("div.row-inline", {}, h("button.btn.secondary", { type: "button", textContent: "Clean up storage", title: "Delete saved pages and files that belong to bookmarks you deleted for good", onclick: () => void pruneStorage() })),
    );
  }
  m.footer.append(h("button.btn.primary", { type: "button", textContent: "Done", onclick: () => m.close() }));
}

// ---------------------------------------------------------------------------
// Command palette
// ---------------------------------------------------------------------------

export interface Command {
  label: string;
  group: string;
  icon?: string;
  hint?: string;
  keywords?: string;
  run: () => void;
}

function fuzzyScore(text: string, q: string): number {
  const t = text.toLowerCase();
  const idx = t.indexOf(q);
  if (idx === 0) return 100;
  if (idx > 0) return 80 - Math.min(idx, 40);
  // subsequence
  let ti = 0;
  let score = 0;
  for (const ch of q) {
    const found = t.indexOf(ch, ti);
    if (found < 0) return -1;
    score += found === ti ? 3 : 1;
    ti = found + 1;
  }
  return score;
}

export function commandPalette(getCommands: (q: string) => Command[]): void {
  const m = openModal("Command palette", { className: "palette-modal" });
  const input = h("input.palette-input", { type: "text", placeholder: "Type a command, collection, tag or bookmark…", spellcheck: false });
  const list = h("div.pick-list.palette-list", { role: "listbox" });
  let active = 0;
  let shown: Command[] = [];
  const render = () => {
    const q = input.value.trim().toLowerCase();
    const all = getCommands(q);
    shown = q
      ? all
          .map((c) => ({ c, s: fuzzyScore(`${c.label} ${c.keywords ?? ""}`, q) }))
          .filter((x) => x.s >= 0)
          .sort((a, b) => b.s - a.s)
          .slice(0, 60)
          .map((x) => x.c)
      : all.slice(0, 60);
    active = Math.min(active, Math.max(0, shown.length - 1));
    let lastGroup = "";
    list.replaceChildren();
    shown.forEach((c, i) => {
      if (c.group !== lastGroup && !q) {
        list.append(h("div.pick-group", { textContent: c.group }));
        lastGroup = c.group;
      }
      list.append(
        h(
          "button.pick-item",
          { type: "button", class: i === active ? "active" : undefined, onclick: () => run(c), onmousemove: () => setActive(i) },
          h("span.pick-icon", { html: c.icon ?? ICON_SEARCH }),
          h("span.pick-label", { textContent: c.label }),
          h("span.pick-hint", { textContent: c.hint ?? (q ? c.group : "") }),
        ),
      );
    });
    if (!shown.length) list.append(h("div.muted.pick-empty", { textContent: "No matches" }));
    list.querySelector(".active")?.scrollIntoView({ block: "nearest" });
  };
  const setActive = (i: number) => {
    if (i === active) return;
    active = i;
    list.querySelectorAll(".pick-item").forEach((el, j) => el.classList.toggle("active", j === i));
  };
  const run = (c: Command) => {
    m.close();
    c.run();
  };
  input.addEventListener("input", () => {
    active = 0;
    render();
  });
  input.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (!shown.length) return;
      active = (active + (e.key === "ArrowDown" ? 1 : -1) + shown.length) % shown.length;
      render();
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (shown[active]) run(shown[active]);
    }
  });
  m.body.append(input, list);
  render();
  input.focus();
}

// ---------------------------------------------------------------------------
// Help
// ---------------------------------------------------------------------------

const SHORTCUTS: [string, string][] = [
  ["Ctrl+K", "Command palette"],
  ["Ctrl+F or /", "Search"],
  ["Ctrl+N", "Add bookmark"],
  ["Ctrl+Shift+N", "New collection"],
  ["Ctrl+V", "Paste links to save them"],
  ["↑ ↓ / J K", "Move through bookmarks"],
  ["Shift+↑ ↓", "Extend selection"],
  ["Enter", "Open selected"],
  ["Ctrl+A", "Select all"],
  ["E / F2", "Edit title"],
  ["F", "Toggle favorite"],
  ["T", "Add tags"],
  ["R", "Read the saved copy"],
  ["M", "Move to collection"],
  ["Delete", "Move to trash"],
  ["Ctrl+Z / Ctrl+Shift+Z", "Undo / redo"],
  ["1 2 3 4", "List / cards / headlines / moodboard"],
  ["Ctrl+I", "Import"],
  ["Ctrl+E", "Export"],
  ["Ctrl+S", "Save to linked file"],
  ["Ctrl+O", "Open & link a bookmarks file"],
  ["Ctrl+,", "Settings"],
  ["Esc", "Clear selection / search"],
];

export function shortcutsDialog(): void {
  const m = openModal("Keyboard shortcuts", { wide: true });
  const table = h("div.shortcut-grid");
  for (const [keys, label] of SHORTCUTS) {
    table.append(
      h("div.shortcut-keys", { html: keys.split(" / ").map((k) => k.split("+").map((x) => `<kbd>${esc(x)}</kbd>`).join("+")).join(" / ") }),
      h("div", { textContent: label }),
    );
  }
  m.body.append(table);
  m.footer.append(h("button.btn.primary", { type: "button", textContent: "Close", onclick: () => m.close() }));
}

export const SEARCH_HELP: [string, string][] = [
  ["word “exact phrase”", "Title, URL, note, description, tags, highlights & saved pages"],
  ["#tag  tag:\"two words\"", "Has tag"],
  ["site:github.com", "From a site"],
  ["type:video", "article · video · image · document · audio · link"],
  ["is:favorite", "also broken · untagged · duplicate · noted · unvisited · highlighted · archived · reminder · file"],
  ["in:Reading", "Inside a collection"],
  ["title:word", "One field only; also note: · link: · excerpt: · highlight:"],
  ["created:2024-05", "Year, month or day added; >2024 after, <2024 before; updated: when changed"],
  ["match:or", "Any of the words and filters is enough"],
  ["-word  -#tag  -site:x", "Exclude"],
];
