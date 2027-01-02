// Leaflet — application controller.
//
// Layout (Raindrop-style):
//   ┌ toolbar: brand · search · add · import/export · undo/redo · tools · prefs ┐
//   │ sidebar           │ main pane                         │ inspector         │
//   │  smart views      │  header (title, sort, layout)     │  cover, title,    │
//   │  collections tree │  bulk bar                         │  URL, note, tags, │
//   │  tags             │  items (list/cards/headlines/…)   │  collection, …    │
//   └ status bar ─────────────────────────────────────────────────────────────┘
//
// State and mutations live in store.ts; formats in parser.ts/formats.ts;
// native calls in backend.ts; dialogs in dialogs.ts; actions in actions.ts.

import { COLOR_NAMES } from "./highlight-bar";
import type { ContentKind, Node } from "./model";
import { allBookmarks, countNodes, findById, HIGHLIGHT_COLORS, isFolder, parseTags, pathTo, tagCounts, tagTotals, tagTree, walk } from "./model";
import {
  DETAILS,
  type Detail,
  type ViewLook,
  addFolder,
  addTagsTo,
  applyLook,
  canRedo,
  canUndo,
  currentFolderId,
  deleteForever,
  deleteSearch,
  derived,
  deleteTag,
  emptyTrash,
  getNode,
  hasOwnLook,
  importForest,
  isInTrash,
  lastBackup,
  libraryVersion,
  loadLibrary,
  mergeDuplicates,
  mergeFolder,
  moveInto,
  moveRelative,
  notify,
  persistNow,
  redo,
  redoLabel,
  removeHighlight,
  removeTagFrom,
  renameTag,
  resetLook,
  restoreFromTrash,
  saveSearch,
  saveUiPrefs,
  setContentSearchHook,
  setFavorite,
  setFileSyncHook,
  setLook,
  setQuery,
  sortAllFolders,
  sortFolder,
  state,
  subscribe,
  trashEmptyFolders,
  undo,
  undoLabel,
  updateHighlight,
  updateNode,
  type DropPosition,
  type Layout,
} from "./store";
import { plainNote, renderNote } from "./note";
import { initLinkChecks } from "./link-check";
import {
  addFiles,
  checkLinksFor,
  storeFiles,
  copyLinks,
  copyText,
  enrich,
  idsMissingMetadata,
  importFromFile,
  importText,
  openAndLinkFile,
  openBookmarks,
  openLink,
  quickAddUrls,
  refreshMetadata,
  saveToLinkedFile,
  syncLinkedFile,
  trashWithUndo,
  openStoredFile,
} from "./actions";
import {
  addBookmarkDialog,
  commandPalette,
  exportDialog,
  folderSelect,
  mergeDialog,
  moveDialog,
  SEARCH_HELP,
  settingsDialog,
  shortcutsDialog,
  type Command,
} from "./dialogs";
import { facetsOf, hasToken, MATCH_ANY, toggleToken, type Facet } from "./filters";
import {
  computeItems,
  deepCount,
  duplicateKeys,
  savedSearch,
  SMART_VIEWS,
  smartCounts,
  SORT_LABELS,
  viewKey,
  viewTitle,
  type Item,
  type SmartView,
  type SortMode,
  type View,
} from "./views";
import { fold, highlightTerms } from "./search";
import { detectKind, domainOf, faviconUrl, isWebUrl } from "./urls";
import { isTauri } from "./backend";
import * as I from "./icons";
import { confirmDialog, esc, formatDate, formatDateTime, h, highlight, promptDialog, relativeTime, showMenu, showMenuAt, toast, type MenuEntry } from "./ui";
import { initBridge } from "./bridge";
import { indexFiles } from "./file-text";
import { EXTENSION_HELP } from "./connect-ui";
import { canView, openDocument } from "./doc-viewer";
import { archiveMany, highlightCard, keepCopy, openExact, openReader, searchPages } from "./pages";
import { initPhone, onLayoutChange, openDrawer, paintBars, phoneLayout } from "./phone";
import { initReminders, reminderDialog } from "./reminders";
import { initSync } from "./sync";
import { checkForUpdates, initUpdates, updateDialog } from "./updates-ui";
import { markOnboardingSeen, shouldShowOnboarding, showTutorial, type TutorialHooks } from "./tutorial";
import defaultBookmarksHtml from "./assets/default-bookmarks.html?raw";
import { parseNetscape } from "./parser";
import "./styles.css";
import { locale, tr, trn } from "./i18n";

const DOUBLE_CLICK_MS = 300;
const DRAG_THRESHOLD = 5;
const PAGE_SIZE = 150;
/** Rows per block in list layouts; blocks far off screen are emptied. */
const CHUNK = 50;

// ---------------------------------------------------------------------------
// Theme & accent
// ---------------------------------------------------------------------------

type Theme = "light" | "dark";
const THEME_KEY = "leaflet.theme";
const ACCENT_KEY = "leaflet.accent";

const ACCENTS = [
  { id: "leaf", label: tr("Leaf"), color: "#7ed957" },
  { id: "ocean", label: tr("Ocean"), color: "#5aa8ff" },
  { id: "berry", label: tr("Berry"), color: "#b78cff" },
  { id: "ember", label: tr("Ember"), color: "#ffa04d" },
  { id: "rose", label: tr("Rose"), color: "#ff6f91" },
  { id: "cyan", label: tr("Cyan"), color: "#4dd6cf" },
  { id: "slate", label: tr("Slate"), color: "#9aa5b1" },
];

const FOLDER_COLORS = ["", "#7ed957", "#5aa8ff", "#b78cff", "#ffa04d", "#ff6f91", "#4dd6cf", "#f5d547", "#9aa5b1"];

let theme: Theme = localStorage.getItem(THEME_KEY) === "light" ? "light" : "dark";
let accent = ACCENTS.some((a) => a.id === localStorage.getItem(ACCENT_KEY)) ? localStorage.getItem(ACCENT_KEY)! : "leaf";

function applyAppearance(): void {
  document.documentElement.dataset.theme = theme;
  document.documentElement.dataset.accent = accent;
  localStorage.setItem(THEME_KEY, theme);
  localStorage.setItem(ACCENT_KEY, accent);
  const btn = document.querySelector<HTMLElement>("#btn-theme");
  if (btn) btn.innerHTML = theme === "dark" ? I.ICON_MOON : I.ICON_SUN;
  paintBars(theme === "dark");
}

function setTheme(t: Theme): void {
  theme = t;
  applyAppearance();
}

function setAccent(id: string): void {
  accent = id;
  applyAppearance();
}

const appearanceHooks = {
  theme: () => theme,
  setTheme,
  accents: ACCENTS,
  accent: () => accent,
  setAccent,
};

// ---------------------------------------------------------------------------
// View state local to the UI
// ---------------------------------------------------------------------------

let items: Item[] = [];
let renderedCount = PAGE_SIZE;
let lastRenderKey = "";
let itemsKey = "";
let drawnKey = "";
let sidebarKey = "";
/** On phones details cover the list, so they open only on request… */
let detailsOpen = false;
/** …and a tap opens a link, unless the user is picking several. */
let selecting = false;
const collapsedTags = new Set<string>(JSON.parse(localStorage.getItem("leaflet.closedTags") ?? "[]"));

const tagsNow = derived((lib) => tagCounts(lib.forest));
const tagTotalsNow = derived((lib) => tagTotals(lib.forest));
const countsNow = derived(smartCounts);
const totalsNow = derived((lib) => countNodes(lib.forest));
let tagsCollapsed = localStorage.getItem("leaflet.tagsCollapsed") === "1";

const $ = <T extends HTMLElement = HTMLElement>(sel: string) => document.querySelector<T>(sel)!;

function setView(v: View): void {
  openDrawer(false);
  detailsOpen = false;
  selecting = false;
  state.view = v;
  state.selection.clear();
  state.focusId = null;
  state.anchorId = null;
  if (v.kind === "collection") {
    // Reveal the collection in the sidebar.
    for (const p of pathTo(state.lib.forest, v.id) ?? []) state.expanded.add(p.id);
  }
  saveUiPrefs();
  notify();
  $("#items").scrollTop = 0;
}

function sameView(a: View, b: View): boolean {
  return viewKey(a) === viewKey(b);
}

// ---------------------------------------------------------------------------
// Shell
// ---------------------------------------------------------------------------

function buildShell(): void {
  $("#app").innerHTML = `
    <header class="toolbar">
      <button id="btn-menu" class="btn icon-btn phone-only" type="button" aria-label="${tr("Collections")}">${I.ICON_MENU}</button>
      <div class="brand">
        <span class="brand-icon">${I.ICON_LEAF}</span>
        <span class="brand-name">Leaflet</span>
      </div>
      <div class="search">
        <span class="search-icon">${I.ICON_SEARCH}</span>
        <input id="search" type="text" placeholder="${tr("Search…  (#tag, site:, type:, is:favorite)")}" autocomplete="off" spellcheck="false" />
        <button id="btn-search-help" class="search-help" type="button" title="${tr("Search syntax")}">?</button>
        <button id="btn-search-clear" class="search-clear" type="button" title="${tr("Clear search")}" hidden>${I.ICON_X}</button>
      </div>
      <div class="toolbar-actions">
        <button id="btn-update" class="btn primary" hidden>${I.ICON_REFRESH}<span>${tr("Update")}</span></button>
        <button id="btn-add" class="btn primary" title="${tr("Add bookmark (Ctrl+N)")}">${I.ICON_PLUS}<span>${tr("Add")}</span></button>
        <button id="btn-more" class="btn icon-btn phone-only" type="button" aria-label="${tr("More")}">${I.ICON_MORE}</button>
        <span class="sep"></span>
        <button id="btn-undo" class="btn icon-btn" title="${tr("Undo (Ctrl+Z)")}">${I.ICON_UNDO}</button>
        <button id="btn-redo" class="btn icon-btn" title="${tr("Redo (Ctrl+Shift+Z)")}">${I.ICON_REDO}</button>
        <span class="sep"></span>
        <button id="btn-import" class="btn icon-btn" title="${tr("Import (Ctrl+I)")}">${I.ICON_IMPORT}</button>
        <button id="btn-export" class="btn icon-btn" title="${tr("Export (Ctrl+E)")}">${I.ICON_EXPORT}</button>
        <button id="btn-tools" class="btn icon-btn" title="${tr("Tools")}">${I.ICON_TOOLS}</button>
        <button id="btn-palette" class="btn icon-btn" title="${tr("Command palette (Ctrl+K)")}">${I.ICON_COMMAND}</button>
        <span class="sep"></span>
        <button id="btn-theme" class="btn icon-btn" title="${tr("Toggle light/dark")}"></button>
        <button id="btn-settings" class="btn icon-btn" title="${tr("Settings (Ctrl+,)")}">${I.ICON_SETTINGS}</button>
        <button id="btn-help" class="btn icon-btn" title="${tr("Help")}">${I.ICON_HELP}</button>
      </div>
    </header>

    <main class="content">
      <div class="scrim" id="scrim"></div>
      <nav class="sidebar" id="sidebar" aria-label="${tr("Collections")}"></nav>
      <div class="resizer" data-panel="sidebar" role="separator" aria-orientation="vertical" aria-label="${tr("Sidebar width")}" tabindex="0" title="${tr("Drag to resize, double-click to reset")}"></div>
      <section class="main-pane">
        <div class="main-header" id="main-header"></div>
        <div class="bulk-bar" id="bulk-bar" hidden></div>
        <div class="items" id="items" tabindex="0" role="listbox" aria-multiselectable="true"></div>
      </section>
      <div class="resizer" data-panel="inspector" role="separator" aria-orientation="vertical" aria-label="${tr("Details panel width")}" tabindex="0" title="${tr("Drag to resize, double-click to reset")}"></div>
      <aside class="inspector-pane" id="inspector-pane">
        <div class="sheet-bar phone-only">
          <button id="btn-close-details" class="btn icon-btn" type="button" aria-label="${tr("Back")}">${I.ICON_BACK}</button>
          <strong>${tr("Details")}</strong>
        </div>
        <div id="inspector" class="inspector"></div>
      </aside>
    </main>

    <footer class="statusbar">
      <span class="brand-mark">Leaflet · Vanguard Arts SRL</span>
      <span id="stats"></span>
      <span id="file-status" class="file-status"></span>
      <span id="save-status" class="dirty-indicator"></span>
    </footer>
  `;
}

// ---------------------------------------------------------------------------
// Rendering — orchestration
// ---------------------------------------------------------------------------

let hitsSeen: unknown = null;
let hitsCount = 0;
function hitsVersion(): number {
  if (hitsSeen !== state.contentHits) {
    hitsSeen = state.contentHits;
    hitsCount++;
  }
  return hitsCount;
}

let lookKey = "";

const inspectorShown = (): boolean => (phoneLayout() ? detailsOpen : state.inspectorOpen);

function render(): void {
  if (lookKey !== viewKey(state.view)) {
    lookKey = viewKey(state.view);
    applyLook();
  }
  const key = `${viewKey(state.view)}|${state.query}|${state.sort}|${state.includeNested}`;
  if (key !== lastRenderKey) {
    renderedCount = PAGE_SIZE;
    lastRenderKey = key;
  }
  const nextItemsKey = `${libraryVersion()}|${key}|${hitsVersion()}`;
  if (nextItemsKey !== itemsKey) {
    itemsKey = nextItemsKey;
    items = computeItems(state.lib, state.view, { terms: state.terms, sort: state.sort, includeNested: state.includeNested, contentHits: state.contentHits });
    // Selection only ever refers to visible items.
    if (state.selection.size) {
      const visible = new Set(items.map((i) => i.node.id));
      for (const id of [...state.selection]) if (!visible.has(id)) state.selection.delete(id);
    }
  }
  renderSidebar();
  renderHeader();
  renderBulkBar();
  renderItems();
  renderInspector();
  renderStatus();
  if (!state.selection.size) selecting = false;
  $("#inspector-pane").hidden = !inspectorShown();
  $('[data-panel="inspector"]').hidden = !inspectorShown();
  $<HTMLButtonElement>("#btn-undo").disabled = !canUndo();
  $<HTMLButtonElement>("#btn-redo").disabled = !canRedo();
  $("#btn-undo").title = canUndo() ? tr("Undo {0} (Ctrl+Z)", undoLabel()) : tr("Nothing to undo");
  $("#btn-redo").title = canRedo() ? tr("Redo {0} (Ctrl+Shift+Z)", redoLabel()) : tr("Nothing to redo");
}

// ---------------------------------------------------------------------------
// Sidebar
// ---------------------------------------------------------------------------

const SMART_ICONS: Record<SmartView, string> = {
  all: I.ICON_ALL,
  unsorted: I.ICON_INBOX,
  favorites: I.ICON_STAR,
  recent: I.ICON_CLOCK,
  highlights: I.ICON_HIGHLIGHT,
  reminders: I.ICON_BELL,
  untagged: I.ICON_UNTAGGED,
  duplicates: I.ICON_DUPES,
  broken: I.ICON_BROKEN,
  trash: I.ICON_TRASH,
};

function renderSidebar(): void {
  const key = `${libraryVersion()}|${viewKey(state.view)}|${tagsCollapsed}|${[...collapsedTags]}|${[...state.expanded]}|${Math.floor(Date.now() / 60_000)}`;
  if (key === sidebarKey || renaming) return;
  sidebarKey = key;
  const side = $("#sidebar");
  const scroll = side.scrollTop;
  const focused = treeKeys ? (document.activeElement as HTMLElement | null)?.closest<HTMLElement>("#tree .row")?.dataset.id : undefined;
  const counts = countsNow();
  const frag = document.createDocumentFragment();

  const smart = h("div.side-section");
  for (const s of SMART_VIEWS) {
    // Hide empty "problem" views to keep the sidebar calm.
    if (["duplicates", "broken", "highlights", "reminders"].includes(s.kind) && counts[s.kind] === 0) continue;
    const active = sameView(state.view, { kind: s.kind });
    smart.append(
      h(
        "div.side-item",
        { class: active ? "active" : undefined, "data-view": s.kind, role: "button", tabindex: 0 },
        h("span.side-icon", { html: SMART_ICONS[s.kind] }),
        h("span.side-label", { textContent: s.label }),
        counts[s.kind] ? h("span.count", { textContent: counts[s.kind].toLocaleString(locale()) }) : null,
      ),
    );
  }
  frag.append(smart);

  if (state.lib.searches?.length) {
    const saved = h("div.side-section");
    for (const s of state.lib.searches) {
      const active = state.view.kind === "search" && state.view.id === s.id;
      saved.append(
        h(
          "div.side-item",
          { class: active ? "active" : undefined, "data-search": s.id, role: "button", tabindex: 0, title: s.query },
          h("span.side-icon", { html: I.ICON_SEARCH }),
          h("span.side-label", { textContent: s.name }),
        ),
      );
    }
    frag.append(h("div.side-heading", {}, h("span", { textContent: tr("Saved searches") })), saved);
  }

  // Collections
  const head = h(
    "div.side-heading",
    {},
    h("span", { textContent: tr("Collections") }),
    h("button.icon-only.small", { type: "button", id: "btn-new-collection", title: tr("New collection (Ctrl+Shift+N)"), html: I.ICON_PLUS }),
  );
  const tree = h("div.tree", { id: "tree", role: "tree" });
  const folders = state.lib.forest.filter(isFolder);
  if (!folders.length) {
    tree.append(h("div.side-empty.muted", { textContent: tr("No collections yet.") }));
  }
  for (const f of folders) tree.append(buildFolderRow(f, 0));
  frag.append(head, tree);

  // Tags
  const tags = tagsNow();
  if (tags.size) {
    const tagHead = h(
      "div.side-heading.clickable",
      { id: "tags-heading", role: "button", tabindex: 0, title: tagsCollapsed ? tr("Show tags") : tr("Hide tags") },
      h("span", { html: `<span class="twisty ${tagsCollapsed ? "" : "open"}">${I.ICON_CHEVRON}</span> ${tr("Tags")}` }),
      h("span.count", { textContent: String(tags.size) }),
    );
    frag.append(tagHead);
    if (!tagsCollapsed) {
      const cloud = h("div.tag-list");
      for (const { tag, count: n, depth, parent } of tagTree(tagTotalsNow(), collapsedTags)) {
        const active = state.view.kind === "tag" && state.view.tag === tag;
        const open = !collapsedTags.has(tag);
        cloud.append(
          h(
            "div.side-item.tag-item",
            { class: active ? "active" : undefined, "data-tag": tag, role: "button", tabindex: 0, title: `#${tag}`, style: depth ? `padding-left:calc(${depth} * var(--indent) + 8px)` : "" },
            parent
              ? h("span.side-icon.tag-twisty", { title: open ? tr("Hide sub-tags") : tr("Show sub-tags"), html: `<span class="twisty ${open ? "open" : ""}">${I.ICON_CHEVRON}</span>` })
              : h("span.side-icon.hash", { textContent: "#" }),
            h("span.side-label", { textContent: tag.split("/").pop()! }),
            h("span.count", { textContent: String(n) }),
          ),
        );
      }
      frag.append(cloud);
    }
  }
  side.replaceChildren(frag);
  side.scrollTop = scroll;
  // One collection can be reached with Tab; the arrow keys do the rest.
  const rows = treeRows();
  const stop = rows.find((r) => r.dataset.id === focused) ?? rows.find((r) => r.matches(".selected")) ?? rows[0];
  if (stop) stop.tabIndex = 0;
  if (focused && stop?.dataset.id === focused) stop.focus({ preventScroll: true });
}

const treeRows = (): HTMLElement[] => [...document.querySelectorAll<HTMLElement>("#tree .row[data-id]")];
/** The collection tree was last reached with the keyboard, not the mouse. */
let treeKeys = false;
/** A collection's name is being edited in the sidebar, so leave it alone. */
let renaming = false;

/** Edit a collection's name where it stands. */
function renameInPlace(id: string): void {
  const node = getNode(id);
  const title = treeRows().find((r) => r.dataset.id === id)?.querySelector<HTMLElement>(".title");
  if (!node || renaming) return;
  if (!title || phoneLayout()) return void renameCollection(id);
  const input = h("input.rename", { type: "text", value: node.title, spellcheck: false, "aria-label": tr("Collection name") });
  const done = (save: boolean) => {
    if (!renaming) return;
    renaming = false;
    sidebarKey = "";
    const name = input.value.trim();
    if (save && name && name !== node.title) updateNode(id, { title: name }, tr("Rename collection"));
    else notify();
  };
  for (const type of ["click", "mousedown", "contextmenu"]) input.addEventListener(type, (e) => e.stopPropagation());
  input.addEventListener("keydown", (e) => {
    e.stopPropagation();
    if (e.key === "Enter" || e.key === "Escape") done(e.key === "Enter");
  });
  input.addEventListener("blur", () => done(true));
  renaming = true;
  title.replaceChildren(input);
  input.focus();
  input.select();
}

function treeKeydown(e: KeyboardEvent, row: HTMLElement): void {
  const id = row.dataset.id!;
  const rows = treeRows();
  const at = rows.indexOf(row);
  const open = state.expanded.has(id);
  const parent = row.closest(".children")?.parentElement?.querySelector<HTMLElement>(":scope > .row");
  const hasChildren = row.hasAttribute("aria-expanded");
  const go = (r: HTMLElement | null | undefined) => {
    if (!r) return;
    row.tabIndex = -1;
    r.tabIndex = 0;
    r.focus();
  };
  const expand = (on: boolean) => {
    if (on) state.expanded.add(id);
    else state.expanded.delete(id);
    saveUiPrefs();
    notify();
  };
  const keys: Record<string, () => void> = {
    ArrowDown: () => go(rows[at + 1]),
    ArrowUp: () => go(rows[at - 1]),
    Home: () => go(rows[0]),
    End: () => go(rows[rows.length - 1]),
    ArrowRight: () => (hasChildren && !open ? expand(true) : hasChildren && go(rows[at + 1])),
    ArrowLeft: () => (hasChildren && open ? expand(false) : go(parent)),
    Enter: () => setView({ kind: "collection", id }),
    " ": () => setView({ kind: "collection", id }),
    F2: () => renameInPlace(id),
    Delete: () => void deleteFolder(id),
  };
  if (!keys[e.key] || e.ctrlKey || e.metaKey || e.altKey) return;
  e.preventDefault();
  e.stopPropagation();
  keys[e.key]();
}

function buildFolderRow(node: Node, depth: number): HTMLElement {
  const subfolders = node.children.filter(isFolder);
  const isOpen = state.expanded.has(node.id);
  const active = state.view.kind === "collection" && state.view.id === node.id;
  const row = h("div.row.folder", {
    "data-id": node.id,
    "data-type": "folder",
    role: "treeitem",
    "aria-expanded": subfolders.length ? String(isOpen) : undefined,
    class: active ? "selected" : undefined,
    tabindex: -1,
  });
  row.style.paddingLeft = `calc(${depth} * var(--indent) + 6px)`;
  row.innerHTML = `
    <span class="twisty${subfolders.length ? "" : " empty"}">${subfolders.length ? I.ICON_CHEVRON : ""}</span>
    <span class="icon"${node.color ? ` style="color:${esc(node.color)}"` : ""}>${node.emoji ? `<span class="emoji">${esc(node.emoji)}</span>` : isOpen && subfolders.length ? I.ICON_FOLDER_OPEN : I.ICON_FOLDER}</span>
    <span class="title">${esc(node.title)}</span>
    <span class="count">${deepCount(node) || ""}</span>
  `;
  const wrapper = h("div.node", {}, row);
  if (isOpen && subfolders.length) {
    const kids = h("div.children", { role: "group" });
    for (const s of subfolders) kids.append(buildFolderRow(s, depth + 1));
    wrapper.append(kids);
  }
  return wrapper;
}

// ---------------------------------------------------------------------------
// Main header & bulk bar
// ---------------------------------------------------------------------------

const LAYOUTS: { id: Layout; label: string; icon: string }[] = [
  { id: "list", label: tr("List"), icon: I.ICON_LIST },
  { id: "cards", label: tr("Cards"), icon: I.ICON_CARDS },
  { id: "headlines", label: tr("Headlines"), icon: I.ICON_HEADLINES },
  { id: "moodboard", label: tr("Moodboard"), icon: I.ICON_MOODBOARD },
];

function renderHeader(): void {
  const header = $("#main-header");
  const v = state.view;
  const crumbs = h("div.crumbs");
  if (v.kind === "collection") {
    const path = pathTo(state.lib.forest, v.id) ?? [];
    for (const p of path) {
      crumbs.append(h("button.crumb", { type: "button", textContent: p.title, onclick: () => setView({ kind: "collection", id: p.id }) }), h("span.crumb-sep", { textContent: "/" }));
    }
  }
  const node = v.kind === "collection" ? findById(state.lib.forest, v.id)?.node : null;
  const title = h("h1.view-title", {}, h("span", { textContent: viewTitle(state.lib, v) }));
  if (node) {
    title.append(h("button.icon-only.small", { type: "button", title: tr("Collection options"), html: "⋯", onclick: (e: MouseEvent) => showFolderMenu(node.id, e.currentTarget as HTMLElement) }));
  }
  const count = h("span.view-count.muted", {
    textContent: v.kind === "trash"
      ? state.query ? trn(items.length, "{0} item found", "{0} items found") : trn(items.length, "{0} item", "{0} items")
      : state.query ? trn(items.length, "{0} bookmark found", "{0} bookmarks found") : trn(items.length, "{0} bookmark", "{0} bookmarks"),
  });

  const controls = h("div.view-controls");
  if (state.query && v.kind !== "all") {
    controls.append(h("button.chip", { type: "button", textContent: tr("Search everywhere"), onclick: () => setView({ kind: "all" }) }));
  }
  if (state.query.trim() && v.kind !== "trash") {
    controls.append(h("button.chip", { type: "button", textContent: tr("Save search"), title: tr("Keep this search in the sidebar"), onclick: () => void saveCurrentSearch() }));
  }
  if (v.kind === "trash") {
    controls.append(
      h("button.btn.danger.small", {
        type: "button",
        textContent: tr("Empty trash"),
        disabled: !state.lib.trash.length,
        onclick: async () => {
          if (await confirmDialog(tr("Empty trash"), trn(state.lib.trash.length, "Permanently delete {0} item? You can still undo right after.", "Permanently delete {0} items? You can still undo right after."), { confirm: tr("Empty trash"), danger: true })) emptyTrash();
        },
      }),
    );
  }
  if (v.kind === "duplicates" && items.length) {
    controls.append(
      h("button.btn.primary.small", {
        type: "button",
        textContent: tr("Merge all duplicates"),
        title: tr("Keep the oldest copy of each link, merge tags & notes into it, move the rest to trash"),
        onclick: () => {
          const n = mergeDuplicates();
          toast(n ? trn(n, "Merged — {0} duplicate moved to trash", "Merged — {0} duplicates moved to trash") : tr("No duplicates"), n ? { label: tr("Undo"), run: () => undo() } : undefined);
        },
      }),
    );
  }
  if (v.kind === "broken" && items.length) {
    controls.append(
      h("button.btn.secondary.small", { type: "button", textContent: tr("Re-check"), onclick: () => void checkLinksFor(items.map((i) => i.node.id)) }),
    );
  }
  if (v.kind === "collection") {
    controls.append(
      h(
        "button.icon-btn.btn.toggle",
        {
          type: "button",
          class: state.includeNested ? "on" : undefined,
          title: tr("Show bookmarks from nested collections"),
          onclick: () => {
            state.includeNested = !state.includeNested;
            saveUiPrefs();
            notify();
          },
        },
        h("span", { html: I.ICON_PIN_NESTED }),
      ),
    );
  }
  const sortBtn = h("button.btn.icon-btn.sort-btn", { type: "button", title: tr("Sort") }, h("span", { html: I.ICON_SORT }), h("span", { textContent: SORT_LABELS[state.sort] }));
  sortBtn.addEventListener("click", () =>
    showMenuAt(
      sortBtn,
      (Object.keys(SORT_LABELS) as SortMode[]).map((s) => ({
        label: SORT_LABELS[s],
        checked: state.sort === s,
        run: () => setLook({ sort: s }),
      })),
    ),
  );
  const seg = h("div.segmented", { role: "group", "aria-label": tr("Layout") });
  LAYOUTS.forEach((l, i) =>
    seg.append(
      h("button", {
        type: "button",
        title: `${l.label} (${i + 1})`,
        class: state.layout === l.id ? "on" : undefined,
        html: l.icon,
        onclick: () => setLayout(l.id),
      }),
    ),
  );
  const inspectorToggle = h("button.btn.icon-btn.toggle", {
    type: "button",
    title: state.inspectorOpen ? tr("Hide details panel") : tr("Show details panel"),
    class: state.inspectorOpen ? "on" : undefined,
    html: I.ICON_NOTE,
    onclick: () => {
      state.inspectorOpen = !state.inspectorOpen;
      saveUiPrefs();
      notify();
    },
  });
  if (v.kind !== "trash") {
    controls.append(
      h(
        "button.btn.icon-btn.toggle.filter-btn",
        {
          type: "button",
          title: tr("Filter by type, tag, date and more"),
          class: state.terms.length ? "on" : undefined,
          onclick: (e: MouseEvent) => {
            const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
            showFilters({ x: r.left, y: r.bottom + 4 });
          },
        },
        h("span", { html: I.ICON_FILTER }),
      ),
    );
  }
  const viewBtn = h("button.btn.icon-btn.view-btn", { type: "button", title: tr("What to show"), "aria-label": tr("What to show"), html: I.ICON_VIEW });
  viewBtn.addEventListener("click", () => {
    const r = viewBtn.getBoundingClientRect();
    showViewMenu(r.left, r.bottom + 4);
  });
  controls.append(sortBtn, seg, viewBtn, inspectorToggle);

  const top = h("div.main-header-top", {}, h("div.main-title", {}, crumbs, title, count), controls);
  header.replaceChildren(top);

  // Sub-collections as chips.
  if (node) {
    const subs = node.children.filter(isFolder);
    if (subs.length) {
      const chips = h("div.subcollections");
      for (const s of subs) {
        chips.append(
          h(
            "button.chip.folder-chip",
            { type: "button", "data-drop-folder": s.id, onclick: () => setView({ kind: "collection", id: s.id }) },
            h("span", { html: I.ICON_FOLDER, style: s.color ? `color:${s.color}` : "" }),
            h("span", { textContent: s.title }),
            h("span.muted", { textContent: String(deepCount(s)) }),
          ),
        );
      }
      header.append(chips);
    }
  }
  const places = state.query ? matchingPlaces() : [];
  if (places.length) header.append(h("div.subcollections", {}, ...places));
}

const KIND_NAMES: Record<ContentKind, string> = { link: tr("Link"), article: tr("Article"), video: tr("Video"), image: tr("Image"), document: tr("Document"), audio: tr("Audio") };

/** Collections and tags whose name has every word that was searched for. */
function matchingPlaces(): HTMLElement[] {
  const words = state.terms.filter((t) => t.field === "text" && !t.negate).map((t) => t.value);
  if (!words.length) return [];
  const fits = (name: string) => words.every((w) => fold(name).includes(w));
  const folders: Node[] = [];
  walk(state.lib.forest, (n) => void (n.type === "folder" && fits(n.title) && folders.push(n)));
  const chip = (icon: string, label: string, count: number, view: View, color?: string) =>
    h(
      "button.chip.folder-chip",
      { type: "button", onclick: () => (applyQuery(""), setView(view)) },
      h("span", { html: icon, style: color ? `color:${color}` : "" }),
      h("span", { textContent: label }),
      h("span.muted", { textContent: String(count) }),
    );
  return [
    ...folders.slice(0, 8).map((f) => chip(I.ICON_FOLDER, f.title, deepCount(f), { kind: "collection", id: f.id }, f.color)),
    ...[...tagsNow()].filter(([t]) => fits(t)).slice(0, 8).map(([t, n]) => chip(I.ICON_TAG, t, n, { kind: "tag", tag: t })),
  ];
}

const DETAIL_LABELS: Record<Detail, string> = { cover: tr("Cover image"), icon: tr("Site icon"), desc: tr("Note or description"), tags: tr("Tags"), domain: tr("Website"), path: tr("Collection"), date: tr("Date") };

/** What the current layout can show of a bookmark. */
function detailsOf(layout: Layout): Detail[] {
  if (layout === "headlines") return ["icon", "tags", "domain", "date"];
  return DETAILS.filter((d) => (d === "cover" ? layout !== "list" : d === "desc" ? layout !== "moodboard" : true));
}

/** Opens again after each choice, so that several can be made in a row. */
function showViewMenu(x: number, y: number): void {
  const choose = (look: ViewLook) => () => {
    setLook(look);
    showViewMenu(x, y);
  };
  showMenu(
    [
      { heading: tr("Show") },
      ...detailsOf(state.layout).map((d) => ({
        label: DETAIL_LABELS[d],
        checked: !state.hidden.includes(d),
        run: choose({ hidden: state.hidden.includes(d) ? state.hidden.filter((x) => x !== d) : [...state.hidden, d] }),
      })),
      { heading: tr("Spacing") },
      { label: tr("Comfortable"), checked: !state.compact, run: choose({ compact: false }) },
      { label: tr("Compact"), checked: state.compact, run: choose({ compact: true }) },
    ],
    x,
    y,
  );
}

function setLayout(l: Layout): void {
  setLook({ layout: l });
}

/** Change the search but stay in this view. */
function applyQuery(q: string): void {
  $<HTMLInputElement>("#search").value = q;
  setQuery(q);
  syncSearchClear();
}

function showFilters(anchor: { x: number; y: number }): void {
  const all = computeItems(state.lib, state.view, { terms: [], sort: "manual", includeNested: state.includeNested });
  const facets = facetsOf(all, state.query, duplicateKeys(state.lib.forest));
  // The menu opens again after each choice, so several can be made in a row.
  const choose = (q: string) => {
    applyQuery(q);
    requestAnimationFrame(() => showFilters(anchor));
  };
  const section = (heading: string, list: Facet[]): MenuEntry[] =>
    list.length ? [{ heading }, ...list.map((f) => ({ label: f.label, count: f.count, checked: f.active, run: () => choose(toggleToken(state.query, f.token)) }))] : [];
  const any = hasToken(state.query, MATCH_ANY);
  const entries: MenuEntry[] = [
    ...(state.query.trim() ? [{ label: tr("Clear search and filters"), icon: I.ICON_X, run: () => applyQuery("") }] : []),
    ...(state.terms.length > 1 || any ? [{ label: tr("Match any of them"), checked: any, run: () => choose(toggleToken(state.query, MATCH_ANY)) }] : []),
    ...section(tr("Type"), facets.types),
    ...section(tr("Bookmarks"), facets.attributes),
    ...section(tr("Tags"), facets.tags),
    ...section(tr("Added"), facets.dates),
  ];
  showMenu(entries.length ? entries : [{ heading: tr("Nothing to filter here") }], anchor.x, anchor.y);
}

function selectedIds(): string[] {
  return [...state.selection];
}

function renderBulkBar(): void {
  const bar = $("#bulk-bar");
  const n = state.selection.size;
  const min = selecting ? 1 : 2;
  bar.hidden = n < min;
  if (n < min) return;
  const ids = selectedIds();
  const inTrash = state.view.kind === "trash";
  const btn = (label: string, icon: string, run: () => void, cls = "") =>
    h("button.btn.small", { type: "button", class: cls || "secondary", onclick: run }, h("span", { html: icon }), h("span", { textContent: label }));
  bar.replaceChildren(
    h("span.bulk-count", { textContent: tr("{0} selected", n) }),
    ...(inTrash
      ? [btn(tr("Restore"), I.ICON_RESTORE, () => restoreFromTrash(ids)), btn(tr("Delete forever"), I.ICON_TRASH, () => void deleteForeverConfirm(ids), "danger")]
      : [
          btn(tr("Open"), I.ICON_OPEN, () => void openBookmarks(ids)),
          btn(tr("Move"), I.ICON_MOVE, () => moveDialog(ids.length, (f) => moveWithToast(ids, f))),
          btn(tr("Tag"), I.ICON_TAG, () => void tagDialog(ids)),
          btn(tr("Favorite"), I.ICON_STAR, () => setFavorite(ids, !ids.every((id) => getNode(id)?.favorite))),
          btn(tr("Copy links"), I.ICON_COPY, () => copyLinks(ids)),
          btn(tr("Export"), I.ICON_EXPORT, () => exportDialog(null, undefined, ids)),
          btn(tr("Remind"), I.ICON_BELL, () => reminderDialog(ids)),
          btn(tr("Save copies"), I.ICON_READER, () => void archiveMany(ids)),
          btn(tr("Refresh"), I.ICON_REFRESH, () => void refreshMetadata(ids)),
          btn(tr("Check"), I.ICON_BROKEN, () => void checkLinksFor(ids)),
          btn(tr("Delete"), I.ICON_TRASH, () => trashWithUndo(ids), "danger"),
        ]),
    h("span.spacer"),
    h("button.btn.small.secondary", { type: "button", textContent: tr("Select all"), onclick: () => selectAll() }),
    h("button.btn.small.secondary", { type: "button", textContent: tr("Clear"), onclick: () => clearSelection() }),
  );
}

async function deleteForeverConfirm(ids: string[]): Promise<void> {
  if (await confirmDialog(tr("Delete permanently"), trn(ids.length, "Permanently delete {0} item?", "Permanently delete {0} items?"), { confirm: tr("Delete"), danger: true })) deleteForever(ids);
}

function moveWithToast(ids: string[], folderId: string | null): void {
  const n = moveInto(ids, folderId);
  if (n) {
    const where = folderId ? getNode(folderId)?.title : tr("Unsorted");
    toast(trn(n, "Moved {0} item to {1}", "Moved {0} items to {1}", where), { label: tr("Undo"), run: () => undo() });
  }
}

async function tagDialog(ids: string[]): Promise<void> {
  const value = await promptDialog(trn(ids.length, "Tag {0} bookmark", "Tag {0} bookmarks"), tr("Tags to add (comma-separated)"), "", {
    confirm: tr("Add tags"),
    placeholder: tr("reading, research"),
    suggestions: [...tagsNow().keys()],
  });
  if (!value) return;
  const tags = parseTags(value);
  if (tags.length) addTagsTo(ids, tags);
}

/** Pick one of the tags that the given bookmarks have, and take it off. */
function untagMenu(ids: string[], x: number, y: number): void {
  const counts = new Map<string, number>();
  for (const id of ids) for (const t of getNode(id)?.tags ?? []) counts.set(t, (counts.get(t) ?? 0) + 1);
  showMenu(
    [
      { heading: tr("Remove a tag") },
      ...[...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([t, n]) => ({ label: `#${t}`, icon: I.ICON_TAG, count: ids.length > 1 ? n : 0, run: () => removeTagFrom(ids, t) })),
    ],
    x,
    y,
  );
}

// ---------------------------------------------------------------------------
// Items
// ---------------------------------------------------------------------------

function iconSrc(node: Node): string | null {
  if (node.icon && (node.icon.startsWith("data:") || (state.settings.remoteImages && /^https?:/i.test(node.icon)))) return node.icon;
  return state.settings.remoteImages ? faviconUrl(node.url) : null;
}

function faviconHtml(node: Node): string {
  const kind = detectKind(node.url);
  const src = iconSrc(node);
  const fallback = I.KIND_ICON[kind] ?? I.ICON_LINK;
  return src
    ? `<img class="favicon" src="${esc(src)}" alt="" loading="lazy" draggable="false" referrerpolicy="no-referrer" data-fallback="${kind}" />`
    : `<span class="kind-icon">${fallback}</span>`;
}

const isRowLayout = (): boolean => state.layout === "list" || state.layout === "headlines";
let chunkObserver: IntersectionObserver | null = null;
let chunks: HTMLElement[] = [];
let searchTerms: string[] = [];
let showPaths = false;

function renderItems(): void {
  const box = $("#items");
  const shape = `${state.compact ? " compact" : ""}${state.hidden.map((d) => ` no-${d}`).join("")}`;
  const key = `${itemsKey}|${state.layout}|${state.settings.remoteImages}|${shape}`;
  if (key === drawnKey) {
    updateItemStates(box);
    return;
  }
  const sameList = drawnKey.split("|").slice(1).join("|") === key.split("|").slice(1).join("|");
  drawnKey = key;
  const scroll = box.scrollTop;
  chunkObserver?.disconnect();
  chunkObserver = null;
  const heights = sameList ? chunks.map((c) => c.style.height) : [];
  chunks = [];
  box.className = `items layout-${state.layout}${shape}${state.selection.size > 1 ? " multi" : ""}`;
  box.replaceChildren();

  if (!items.length) {
    box.append(emptyStateEl());
    return;
  }
  searchTerms = highlightTerms(state.terms);
  showPaths = state.view.kind !== "collection" || state.includeNested;
  if (isRowLayout()) renderChunks(box, heights);
  else appendCards(box, 0, Math.min(renderedCount, items.length));
  box.scrollTop = sameList ? scroll : 0;
  if (isRowLayout()) fillVisible(box);
}

/**
 * Rows: every block exists from the start with an estimated height, so the
 * scrollbar is right, but only the blocks near the screen hold elements.
 */
function renderChunks(box: HTMLElement, heights: string[]): void {
  const estimate = (state.layout === "headlines" ? 34 : 61 - (state.hidden.includes("desc") ? 14 : 0)) * (state.compact ? 0.8 : 1) * CHUNK;
  const observer = new IntersectionObserver(
    (entries) => {
      for (const e of entries) {
        const el = e.target as HTMLElement;
        if (e.isIntersecting) fillChunk(box, el);
        else emptyChunk(el);
      }
    },
    { root: box, rootMargin: "1200px 0px" },
  );
  for (let i = 0; i * CHUNK < items.length; i++) {
    const el = h("div.chunk", { "data-chunk": i });
    const last = Math.min(items.length - i * CHUNK, CHUNK);
    el.style.height = heights[i] || `${(estimate * last) / CHUNK}px`;
    chunks.push(el);
    box.append(el);
    observer.observe(el);
  }
  chunkObserver = observer;
}

function fillChunk(box: HTMLElement, el: HTMLElement): void {
  if (el.firstChild) return;
  const i = Number(el.dataset.chunk);
  const before = el.offsetHeight;
  const above = el.offsetTop + before <= box.scrollTop + box.offsetTop;
  el.style.height = "";
  el.append(...items.slice(i * CHUNK, (i + 1) * CHUNK).map((it) => itemEl(it, searchTerms, showPaths)));
  // Keep what the user is looking at in place when a block above changes size.
  if (above) box.scrollTop += el.offsetHeight - before;
}

function emptyChunk(el: HTMLElement): void {
  if (!el.firstChild) return;
  el.style.height = `${el.offsetHeight}px`;
  el.replaceChildren();
}

/** Fill what is on screen right away instead of waiting for the observer. */
function fillVisible(box: HTMLElement): void {
  const top = box.scrollTop + box.offsetTop;
  for (const el of chunks) {
    if (el.offsetTop > top + box.clientHeight) break;
    if (el.offsetTop + el.offsetHeight >= top) fillChunk(box, el);
  }
}

/** Cards: built in pages as the user scrolls, without rebuilding earlier ones. */
function appendCards(box: HTMLElement, from: number, to: number): void {
  box.append(...items.slice(from, to).map((it) => itemEl(it, searchTerms, showPaths)));
  renderedCount = to;
  if (to >= items.length) return;
  const more = h("div.load-more", { textContent: tr("Showing {0} of {1} — scroll for more", to.toLocaleString(locale()), items.length.toLocaleString(locale())) });
  box.append(more);
  chunkObserver = new IntersectionObserver(
    (entries) => {
      if (entries.some((e) => e.isIntersecting)) moreCards(box, to + PAGE_SIZE * 2);
    },
    { root: box, rootMargin: "600px" },
  );
  chunkObserver.observe(more);
}

function moreCards(box: HTMLElement, to: number): void {
  chunkObserver?.disconnect();
  box.querySelector(".load-more")?.remove();
  appendCards(box, renderedCount, Math.min(to, items.length));
}

/** Make sure the item at `index` exists in the page. */
function showItem(index: number): void {
  const box = $("#items");
  if (isRowLayout()) {
    const el = chunks[Math.floor(index / CHUNK)];
    if (el && !el.firstChild) {
      box.scrollTop = el.offsetTop - box.offsetTop;
      fillChunk(box, el);
    }
  } else if (index >= renderedCount) moreCards(box, index + PAGE_SIZE);
}

/** Selection changed but the list did not: only touch the affected rows. */
function updateItemStates(box: HTMLElement): void {
  box.classList.toggle("multi", state.selection.size > 1);
  for (const el of box.querySelectorAll<HTMLElement>(".item[data-id]")) {
    const id = el.dataset.id!;
    const selected = state.selection.has(id);
    if (el.classList.contains("selected") !== selected) {
      el.classList.toggle("selected", selected);
      el.setAttribute("aria-selected", String(selected));
    }
    el.classList.toggle("focused", state.focusId === id);
  }
}

function itemEl(item: Item, terms: string[], showPath: boolean): HTMLElement {
  const n = item.node;
  const selected = state.selection.has(n.id);
  const focused = state.focusId === n.id;
  const el = h("div.item", {
    "data-id": n.id,
    "data-type": n.type,
    role: "option",
    "aria-selected": String(selected),
    class: [selected ? "selected" : "", focused ? "focused" : "", n.broken ? "is-broken" : ""].filter(Boolean).join(" ") || undefined,
  });
  const domain = n.type === "bookmark" ? domainOf(n.url) : "";
  const title = highlight(n.title, terms);
  const tags = (n.tags ?? []).map((t) => `<span class="tag" data-tag="${esc(t)}">#${highlight(t, terms)}</span>`).join("");
  const where = item.trash
    ? tr("Deleted {0}", relativeTime(item.trash.deletedAt))
    : showPath && item.path.length
      ? item.path.map((p) => p.title).join(" / ")
      : "";
  const extras = `${n.highlights?.length ? `<span class="badge" title="${tr("Highlights")}">${I.ICON_HIGHLIGHT}${n.highlights.length}</span>` : ""}${
    n.remindAt ? `<span class="badge${n.remindAt * 1000 <= Date.now() ? " due" : ""}" title="${tr("Reminder: {0}", esc(formatDateTime(n.remindAt)))}">${I.ICON_BELL}</span>` : ""
  }${n.archivedAt ? `<span class="badge" title="${tr("A copy of this page is saved")}">${I.ICON_READER}</span>` : ""}`;
  const star = n.favorite ? `<span class="fav" title="${tr("Favorite")}">${I.ICON_STAR_FILLED}</span>` : "";
  const broken = n.broken ? `<span class="badge danger" title="${tr("This link looked dead at the last check")}">${tr("broken")}</span>` : "";
  const marks = broken + extras;
  const check = `<span class="check" title="${tr("Select")}">${I.ICON_CHECK}</span><button class="item-more phone-only" type="button" aria-label="${tr("Options")}">${I.ICON_MORE}</button>`;
  const quote = state.view.kind === "highlights" ? n.highlights?.map((x) => `“${x.text}”`).join("  ") : "";
  const desc = quote || (n.note && plainNote(n.note)) || n.excerpt || "";
  const icon = n.type === "folder" ? `<span class="kind-icon">${I.ICON_FOLDER}</span>` : faviconHtml(n);

  switch (state.layout) {
    case "headlines":
      el.innerHTML = `${check}<span class="item-icon">${icon}</span><span class="item-title">${title}</span>${star}${marks}<span class="item-tags">${tags}</span><span class="item-domain">${esc(domain)}</span><span class="item-date">${formatDate(n.addDate)}</span>`;
      break;
    case "cards":
    case "moodboard": {
      const coverSrc = n.cover && state.settings.remoteImages ? n.cover : null;
      const initial = esc((domain || n.title || "?").charAt(0).toUpperCase());
      const cover = coverSrc
        ? `<div class="cover"><img class="cover-img" src="${esc(coverSrc)}" alt="" loading="lazy" draggable="false" referrerpolicy="no-referrer" /></div>`
        : state.layout === "cards"
          ? `<div class="cover placeholder"><span>${initial}</span></div>`
          : "";
      el.innerHTML = `${cover}${check}<div class="card-body"><div class="item-title">${title}</div>${
        desc && state.layout === "cards" ? `<div class="item-desc">${highlight(desc, terms)}</div>` : ""
      }<div class="item-tags">${tags}</div><div class="item-meta"><span class="item-icon">${icon}</span><span class="item-domain">${esc(domain)}</span>${star}${marks}<span class="item-date">${formatDate(n.addDate)}</span></div>${
        where ? `<div class="item-path">${esc(where)}</div>` : ""
      }</div>`;
      break;
    }
    default:
      el.innerHTML = `${check}<span class="item-icon">${icon}</span><div class="item-main"><div class="item-title-row"><span class="item-title">${title}</span>${star}${marks}</div>${
        desc ? `<div class="item-desc">${highlight(desc, terms)}</div>` : ""
      }<div class="item-meta"><span class="item-domain">${esc(domain)}</span>${where ? `<span class="item-path">${esc(where)}</span>` : ""}<span class="item-date" title="${esc(formatDateTime(n.addDate))}">${formatDate(n.addDate)}</span><span class="item-tags">${tags}</span></div></div>`;
  }
  return el;
}

function emptyStateEl(): HTMLElement {
  const v = state.view;
  if (!state.lib.forest.length && v.kind !== "trash") {
    const box = h("div.empty-state");
    box.innerHTML = `
      <div class="empty-icon">${I.ICON_LEAF}</div>
      <h2>${tr("Your little corner starts empty")}</h2>
      <p>${tr("Save your first link, bring in your browser bookmarks, or take a one-minute tour.")}</p>
      <div class="empty-actions">
        <button class="btn primary" data-act="add">${tr("Add a link")}</button>
        <button class="btn secondary" data-act="import">${tr("Import bookmarks")}</button>
        <button class="btn secondary" data-act="tour">${tr("Take the tour")}</button>
      </div>
      <p class="muted small">${phoneLayout() ? tr("Tip: in your browser, tap Share and choose Leaflet.") : tr("Tip: paste a URL anywhere (Ctrl+V) or drag a link in from your browser.")}</p>`;
    box.querySelector('[data-act="add"]')!.addEventListener("click", () => openAddDialog());
    box.querySelector('[data-act="import"]')!.addEventListener("click", () => void importFromFile());
    box.querySelector('[data-act="tour"]')!.addEventListener("click", () => showTutorial(tutorialHooks()));
    return box;
  }
  const messages: Partial<Record<View["kind"], string>> = {
    favorites: tr("No favorites yet. Use the star in a bookmark's details to add one."),
    trash: tr("The trash is empty."),
    duplicates: tr("No duplicate links. Nice and tidy!"),
    broken: tr("No broken links found. Use Tools → Check all links to scan your library."),
    untagged: tr("Every bookmark has at least one tag."),
    recent: tr("Nothing added in the last 30 days."),
    unsorted: tr("Nothing unsorted — every bookmark lives in a collection."),
    collection: tr("This collection is empty. Add a link, or move bookmarks into it."),
  };
  const text = state.query ? tr("Nothing matches “{0}” here.", state.query) : messages[v.kind] ?? tr("Nothing here yet.");
  return h("div.empty-state.small", {}, h("div.empty-icon", { html: I.ICON_LEAF }), h("p", { textContent: text }));
}

// ---------------------------------------------------------------------------
// Inspector
// ---------------------------------------------------------------------------

let inspectorKey = "";

function renderInspector(): void {
  const panel = $("#inspector");
  if (!inspectorShown()) return;
  // Don't rebuild while the user is typing in the inspector (keeps focus/caret).
  const active = document.activeElement;
  const key = `${state.focusId}|${state.selection.size}|${viewKey(state.view)}`;
  if (active && panel.contains(active) && (active as HTMLElement).matches("input, textarea, select") && key === inspectorKey) return;
  inspectorKey = key;
  panel.replaceChildren();

  if (state.selection.size > 1) {
    const ids = selectedIds();
    const nodes = ids.map(getNode).filter((n): n is Node => !!n);
    const tagSet = new Map<string, number>();
    for (const n of nodes) for (const t of n.tags ?? []) tagSet.set(t, (tagSet.get(t) ?? 0) + 1);
    panel.append(
      h("div.inspector-section", {}, h("h2", { textContent: tr("{0} selected", ids.length) }), h("p.muted", { textContent: tr("Use the toolbar above the list for bulk actions.") })),
    );
    if (tagSet.size) {
      const tags = h("div.tag-editor.readonly");
      for (const [t, c] of tagSet) {
        tags.append(
          h("span.tag-chip", {}, h("span", { textContent: `#${t}${c < nodes.length ? ` (${c})` : ""}` }), h("button", { type: "button", title: tr("Remove #{0} from selection", t), html: "×", onclick: () => removeTagFrom(ids, t) })),
        );
      }
      panel.append(h("div.inspector-section", {}, h("span.field-label", { textContent: tr("Tags in selection") }), tags));
    }
    return;
  }

  const node = state.focusId ? getNode(state.focusId) : null;
  if (node && node.type === "bookmark") return renderBookmarkInspector(panel, node);
  if (node && node.type === "folder") return renderFolderInspector(panel, node);
  if (state.view.kind === "collection") {
    const f = getNode(state.view.id);
    if (f) return renderFolderInspector(panel, f);
  }
  renderOverview(panel);
}

function field(label: string, control: HTMLElement, extra?: HTMLElement | null): HTMLElement {
  return h("label.field", {}, h("span.field-label", {}, label, extra ?? null), control);
}

function renderBookmarkInspector(panel: HTMLElement, node: Node): void {
  const trashed = isInTrash(node.id);
  if (node.cover && state.settings.remoteImages) {
    panel.append(h("div.inspector-cover", {}, h("img", { src: node.cover, alt: "", referrerpolicy: "no-referrer", draggable: false })));
  }

  const head = h(
    "div.inspector-head",
    {},
    h("span.item-icon", { html: faviconHtml(node) }),
    h("span.inspector-domain", { textContent: domainOf(node.url) || tr("Bookmark") }),
    h("button.icon-only.fav-toggle", {
      type: "button",
      title: node.favorite ? tr("Remove from favorites (F)") : tr("Add to favorites (F)"),
      class: node.favorite ? "on" : undefined,
      html: node.favorite ? I.ICON_STAR_FILLED : I.ICON_STAR,
      disabled: trashed,
      onclick: () => setFavorite([node.id], !node.favorite),
    }),
  );
  panel.append(head);

  const title = h("textarea.title-input", { rows: 2, value: node.title, spellcheck: false, name: "title", disabled: trashed });
  title.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      title.blur();
    }
  });
  title.addEventListener("change", () => updateNode(node.id, { title: title.value.replace(/\s+/g, " ").trim() || node.title }, tr("Rename")));

  const url = h("input", { type: "url", value: node.url, spellcheck: false, name: "url", disabled: trashed });
  url.addEventListener("change", () => updateNode(node.id, { url: url.value.trim() }, tr("Edit URL")));
  const urlActions = h(
    "span.field-actions",
    {},
    h("button.icon-only.small", { type: "button", title: tr("Copy link"), html: I.ICON_COPY, onclick: (e: Event) => (e.preventDefault(), void copyText(node.url)) }),
    h("button.icon-only.small", { type: "button", title: tr("Open in browser"), html: I.ICON_OPEN, onclick: (e: Event) => (e.preventDefault(), void openBookmarks([node.id])) }),
  );

  const note = h("textarea", { rows: 4, value: node.note ?? "", placeholder: tr("Add a note…"), name: "note", disabled: trashed });
  note.addEventListener("change", () => updateNode(node.id, { note: note.value.trim() }, tr("Edit note")));
  const noteField = field(tr("Note"), noteBox(note, trashed));

  const form = h("div.inspector-form", {}, field(tr("Title"), title), field("URL", url, urlActions));

  if (node.excerpt) form.append(h("div.field", {}, h("span.field-label", { textContent: tr("Description") }), h("p.excerpt", { textContent: node.excerpt })));
  form.append(noteField, field(tr("Tags"), tagEditor(node, trashed)));
  if (node.highlights?.length) form.append(highlightList(node, trashed));

  if (!trashed) {
    const parentId = findById(state.lib.forest, node.id)?.parentNode?.id ?? null;
    const folder = folderSelect(parentId);
    folder.addEventListener("change", () => moveWithToast([node.id], folder.value || null));
    form.append(field(tr("Collection"), folder));
  }
  panel.append(form);

  const kind = detectKind(node.url);
  const meta = h(
    "dl.meta-list",
    {},
    h("dt", { textContent: tr("Type") }),
    h("dd", { textContent: KIND_NAMES[kind] }),
    h("dt", { textContent: tr("Added") }),
    h("dd", { textContent: formatDateTime(node.addDate) }),
    h("dt", { textContent: tr("Last opened") }),
    h("dd", { textContent: node.lastVisit ? relativeTime(node.lastVisit) : tr("Never") }),
    h("dt", { textContent: tr("Modified") }),
    h("dd", { textContent: node.lastModified ? relativeTime(node.lastModified) : "—" }),
    h("dt", { textContent: tr("Saved copy") }),
    h("dd", { textContent: node.archivedAt ? relativeTime(node.archivedAt) : node.file && isWebUrl(node.url) ? tr("File kept") : tr("None") }),
    h("dt", { textContent: tr("Reminder") }),
    h("dd", { textContent: node.remindAt ? formatDateTime(node.remindAt) : tr("None") }),
    h("dt", { textContent: tr("Link check") }),
    h("dd", { textContent: node.checkedAt ? `${node.broken ? tr("Broken") : "OK"} · ${relativeTime(node.checkedAt)}` : tr("Not checked") }),
  );
  panel.append(meta);

  const actions = h("div.inspector-actions");
  if (trashed) {
    actions.append(
      h("button.btn.primary", { type: "button", textContent: tr("Restore"), onclick: () => restoreFromTrash([node.id]) }),
      h("button.btn.danger", { type: "button", textContent: tr("Delete forever"), onclick: () => void deleteForeverConfirm([node.id]) }),
    );
  } else {
    actions.append(
      h("button.btn.primary", { type: "button", onclick: () => void openBookmarks([node.id]) }, h("span", { html: I.ICON_OPEN }), h("span", { textContent: tr("Open") })),
      ...(isWebUrl(node.url)
        ? [
            node.archivedAt || canView(node)
              ? h("button.btn.secondary", { type: "button", title: tr("Read the saved copy (R)"), onclick: () => void openReader(node.id) }, h("span", { html: I.ICON_READER }), h("span", { textContent: tr("Read") }))
              : h("button.btn.secondary", { type: "button", title: tr("Save a readable copy of the page"), onclick: () => void archiveMany([node.id]) }, h("span", { html: I.ICON_READER }), h("span", { textContent: tr("Save copy") })),
          ]
        : []),
      h("button.btn.secondary", { type: "button", onclick: () => reminderDialog([node.id]) }, h("span", { html: I.ICON_BELL }), h("span", { textContent: tr("Remind") })),
      h("button.btn.secondary", { type: "button", title: tr("Re-fetch title, description, cover & icon"), onclick: () => void refreshMetadata([node.id]) }, h("span", { html: I.ICON_REFRESH }), h("span", { textContent: tr("Refresh") })),
      h("button.btn.secondary", { type: "button", onclick: () => void checkLinksFor([node.id]) }, h("span", { html: I.ICON_BROKEN }), h("span", { textContent: tr("Check") })),
      h("button.btn.danger", { type: "button", onclick: () => trashWithUndo([node.id]) }, h("span", { html: I.ICON_TRASH }), h("span", { textContent: tr("Delete") })),
    );
  }
  panel.append(actions);
}

/** A note that is shown formatted, and edited as text after a click on it. */
function noteBox(input: HTMLTextAreaElement, readonly: boolean): HTMLElement {
  if (!input.value.trim()) return input;
  const view = h("div.note-view", { tabIndex: readonly ? undefined : 0, title: readonly ? undefined : tr("Click to edit") });
  view.append(renderNote(input.value));
  const box = h("div", {}, view, input);
  input.hidden = true;
  const edit = () => {
    if (readonly) return;
    input.style.height = `${Math.max(view.offsetHeight + 24, 96)}px`;
    view.hidden = true;
    input.hidden = false;
    input.focus();
  };
  view.addEventListener("click", (e) => {
    e.preventDefault(); // the label around it would pass the click on
    const a = (e.target as HTMLElement).closest("a");
    if (a) void openLink(a.href);
    else if (!getSelection()?.toString()) edit();
  });
  view.addEventListener("keydown", (e) => {
    if (e.target !== view || e.key !== "Enter") return;
    e.preventDefault();
    e.stopPropagation();
    edit();
  });
  input.addEventListener("blur", () => {
    view.replaceChildren(renderNote(input.value));
    if (!input.value.trim()) return;
    input.hidden = true;
    view.hidden = false;
  });
  return box;
}

function highlightList(node: Node, readonly: boolean): HTMLElement {
  const box = h("div.field", {}, h("span.field-label", { textContent: tr("Highlights ({0})", node.highlights!.length) }));
  for (const x of node.highlights!) {
    const actions = readonly
      ? null
      : h(
          "div.hl-actions",
          {},
          ...HIGHLIGHT_COLORS.map((c) => h("button.hl-dot", { type: "button", class: `hl-${c}${c === x.color ? " on" : ""}`, title: COLOR_NAMES[c], "aria-label": tr("Color: {0}", COLOR_NAMES[c]), onclick: () => updateHighlight(node.id, x.id, { color: c }) })),
          h("span.spacer"),
          x.page && canView(node) ? h("button.icon-only.small", { type: "button", title: /\.pdf$/i.test(node.file!) ? tr("Show on page {0}", x.page) : tr("Show in the book"), html: I.ICON_READER, onclick: () => void openDocument(node.id, x.id) }) : null,
          h("button.icon-only.small", { type: "button", title: tr("Copy"), html: I.ICON_COPY, onclick: () => void copyText(x.text, tr("Highlight")) }),
          h("button.icon-only.small", {
            type: "button",
            title: x.note ? tr("Edit note") : tr("Add a note"),
            html: I.ICON_NOTE,
            onclick: async () => {
              const text = await promptDialog(tr("Note on this highlight"), tr("Note"), x.note ?? "", { confirm: tr("Save") });
              if (text !== null) updateHighlight(node.id, x.id, { note: text });
            },
          }),
          h("button.icon-only.small", { type: "button", title: tr("Delete highlight"), html: I.ICON_TRASH, onclick: () => removeHighlight(node.id, x.id) }),
        );
    box.append(highlightCard(x, actions));
  }
  return box;
}

function tagEditor(node: Node, readonly: boolean): HTMLElement {
  const box = h("div.tag-editor");
  for (const t of node.tags ?? []) {
    box.append(
      h(
        "span.tag-chip",
        {},
        h("button.tag-link", { type: "button", textContent: `#${t}`, title: tr("Show #{0}", t), onclick: (e: Event) => (e.preventDefault(), setView({ kind: "tag", tag: t })) }),
        readonly ? null : h("button", { type: "button", title: tr("Remove #{0}", t), html: "×", onclick: (e: Event) => (e.preventDefault(), removeTagFrom([node.id], t)) }),
      ),
    );
  }
  if (!readonly) {
    const input = h("input.tag-input", { type: "text", placeholder: node.tags?.length ? "" : tr("Add tags…"), spellcheck: false, list: "inspector-tags-dl", name: "tags" });
    const commit = () => {
      const tags = parseTags(input.value);
      input.value = "";
      if (tags.length) addTagsTo([node.id], tags);
    };
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === ",") {
        e.preventDefault();
        commit();
        // Keep typing more tags after the re-render.
        requestAnimationFrame(() => document.querySelector<HTMLInputElement>("#inspector .tag-input")?.focus());
      } else if (e.key === "Backspace" && !input.value && node.tags?.length) {
        removeTagFrom([node.id], node.tags[node.tags.length - 1]);
        requestAnimationFrame(() => document.querySelector<HTMLInputElement>("#inspector .tag-input")?.focus());
      }
    });
    input.addEventListener("blur", commit);
    box.append(input, h("datalist", { id: "inspector-tags-dl" }, ...[...tagsNow().keys()].map((t) => h("option", { value: t }))));
    box.addEventListener("click", (e) => {
      if (e.target === box) input.focus();
    });
  }
  return box;
}

function renderFolderInspector(panel: HTMLElement, node: Node): void {
  const trashed = isInTrash(node.id);
  const { folders, bookmarks } = countNodes(node.children);
  panel.append(
    h(
      "div.inspector-head",
      {},
      h("span.item-icon", { html: I.ICON_FOLDER, style: node.color ? `color:${node.color}` : "" }),
      h("span.inspector-domain", { textContent: tr("Collection") }),
    ),
  );
  const title = h("input", { type: "text", value: node.title, spellcheck: false, disabled: trashed });
  title.addEventListener("change", () => updateNode(node.id, { title: title.value.trim() || node.title }, tr("Rename collection")));
  const note = h("textarea", { rows: 3, value: node.note ?? "", placeholder: tr("Describe this collection…"), disabled: trashed });
  note.addEventListener("change", () => updateNode(node.id, { note: note.value.trim() }, tr("Edit description")));
  const emoji = h("input.emoji-input", { type: "text", value: node.emoji ?? "", placeholder: "📁", maxlength: 16, disabled: trashed });
  emoji.addEventListener("change", () => {
    const first = [...new Intl.Segmenter().segment(emoji.value.trim())][0]?.segment ?? "";
    updateNode(node.id, { emoji: first }, tr("Collection icon"));
  });
  const colors = h("div.color-row");
  for (const c of FOLDER_COLORS) {
    const b = h("button.swatch.small", { type: "button", title: c || tr("Default"), class: (node.color ?? "") === c ? "active" : undefined, disabled: trashed });
    b.style.setProperty("--c", c || "var(--text-faint)");
    b.addEventListener("click", () => updateNode(node.id, { color: c }, tr("Collection color")));
    colors.append(b);
  }
  panel.append(
    h(
      "div.inspector-form",
      {},
      field(tr("Name"), title),
      field(tr("Description"), note),
      h("div.field", {}, h("span.field-label", { textContent: tr("Color") }), colors),
      field(tr("Icon (one emoji)"), emoji),
    ),
    h(
      "dl.meta-list",
      {},
      h("dt", { textContent: tr("Bookmarks") }),
      h("dd", { textContent: bookmarks.toLocaleString(locale()) }),
      h("dt", { textContent: tr("Sub-collections") }),
      h("dd", { textContent: folders.toLocaleString(locale()) }),
      h("dt", { textContent: tr("Created") }),
      h("dd", { textContent: formatDate(node.addDate) }),
    ),
  );
  const actions = h("div.inspector-actions");
  if (trashed) {
    actions.append(h("button.btn.primary", { type: "button", textContent: tr("Restore"), onclick: () => restoreFromTrash([node.id]) }));
  } else {
    actions.append(
      h("button.btn.primary", { type: "button", textContent: tr("Add bookmark here"), onclick: () => openAddDialog(node.id) }),
      h("button.btn.secondary", { type: "button", textContent: tr("New sub-collection"), onclick: () => void newCollection(node.id) }),
      h("button.btn.secondary", { type: "button", textContent: tr("Export…"), onclick: () => exportDialog(node.id, node.title) }),
      h("button.btn.danger", { type: "button", textContent: tr("Delete"), onclick: () => void deleteFolder(node.id) }),
    );
  }
  panel.append(actions);
}

function renderOverview(panel: HTMLElement): void {
  const all = allBookmarks(state.lib.forest);
  const { folders } = countNodes(state.lib.forest);
  const domains = new Map<string, number>();
  for (const { node } of all) {
    const d = domainOf(node.url);
    if (d) domains.set(d, (domains.get(d) ?? 0) + 1);
  }
  const topDomains = [...domains].sort((a, b) => b[1] - a[1]).slice(0, 8);
  const topTags = [...tagsNow()].sort((a, b) => b[1] - a[1]).slice(0, 12);
  panel.append(
    h("div.inspector-section", {}, h("h2", { textContent: tr("Library") }), h("div.stat-grid", {}, stat(all.length, tr("bookmarks")), stat(folders, tr("collections")), stat(tagsNow().size, tr("tags")), stat(all.filter((i) => i.node.favorite).length, tr("favorites")))),
  );
  if (topDomains.length) {
    const list = h("div.rank-list");
    for (const [d, c] of topDomains) {
      list.append(h("button.rank-item", { type: "button", onclick: () => searchFor(`site:${d}`) }, h("span", { textContent: d }), h("span.muted", { textContent: String(c) })));
    }
    panel.append(h("div.inspector-section", {}, h("span.field-label", { textContent: tr("Top sites") }), list));
  }
  if (topTags.length) {
    const cloud = h("div.tag-editor.readonly");
    for (const [t, c] of topTags) cloud.append(h("button.tag-chip.tag-link", { type: "button", textContent: `#${t} ${c}`, onclick: () => setView({ kind: "tag", tag: t }) }));
    panel.append(h("div.inspector-section", {}, h("span.field-label", { textContent: tr("Popular tags") }), cloud));
  }
  panel.append(h("p.muted.small.inspector-hint", { textContent: tr("Select a bookmark to see and edit its details. Press Ctrl+K for the command palette.") }));
}

function stat(n: number, label: string): HTMLElement {
  return h("div.stat", {}, h("strong", { textContent: n.toLocaleString(locale()) }), h("span.muted", { textContent: label }));
}

async function saveCurrentSearch(): Promise<void> {
  const query = state.query.trim();
  const name = await promptDialog(tr("Save this search"), tr("Name"), query, { confirm: tr("Save") });
  if (name) {
    saveSearch(name, query);
    toast(tr("Search saved in the sidebar"), { label: tr("Undo"), run: () => undo() });
  }
}

function idsWithoutCopy(): string[] {
  return allBookmarks(state.lib.forest)
    .filter((i) => isWebUrl(i.node.url) && !i.node.archivedAt && !i.node.broken)
    .map((i) => i.node.id);
}

function searchFor(q: string): void {
  const input = $<HTMLInputElement>("#search");
  input.value = q;
  setQuery(q);
  if (state.view.kind !== "all") setView({ kind: "all" });
  syncSearchClear();
}

// ---------------------------------------------------------------------------
// Status bar
// ---------------------------------------------------------------------------

function renderStatus(): void {
  const { folders, bookmarks } = totalsNow();
  $("#stats").textContent = `${trn(bookmarks, "{0} bookmark", "{0} bookmarks")} · ${trn(folders, "{0} collection", "{0} collections")}`;
  const file = $("#file-status");
  if (state.linkedFile) {
    const name = state.linkedFile.split(/[\\/]/).pop();
    file.textContent = `⇄ ${name}${state.fileDirty ? " (unsynced)" : ""}`;
    file.title = tr("Linked to {0}", state.linkedFile);
  } else {
    file.textContent = "";
  }
  $(".statusbar").classList.toggle("failed", !!state.saveError);
  const save = $("#save-status");
  save.textContent = state.saveError ? tr("⚠ Save failed") : tr("Saved");
  save.title = state.saveError ?? tr("Your library is saved automatically");
  save.classList.toggle("dirty", !!state.saveError);
  const backupError = state.settings.backupFolder && lastBackup().error;
  if (!state.saveError && backupError) {
    save.textContent = tr("Saved · ⚠ backup folder");
    save.title = tr("The copy in {0} failed: {1}", state.settings.backupFolder, backupError);
  }
}

// ---------------------------------------------------------------------------
// Selection
// ---------------------------------------------------------------------------

function focusItem(id: string | null, opts: { extend?: boolean; toggle?: boolean } = {}): void {
  if (!id) {
    state.focusId = null;
    notify();
    return;
  }
  if (opts.extend && state.anchorId) {
    const ids = items.map((i) => i.node.id);
    const a = ids.indexOf(state.anchorId);
    const b = ids.indexOf(id);
    if (a >= 0 && b >= 0) {
      state.selection = new Set(ids.slice(Math.min(a, b), Math.max(a, b) + 1));
    }
  } else if (opts.toggle) {
    if (state.selection.has(id)) state.selection.delete(id);
    else state.selection.add(id);
    state.anchorId = id;
  } else {
    state.selection = new Set([id]);
    state.anchorId = id;
  }
  state.focusId = id;
  notify();
  requestAnimationFrame(() => document.querySelector(`.item[data-id="${CSS.escape(id)}"]`)?.scrollIntoView({ block: "nearest" }));
}

function moveFocus(delta: number, extend: boolean): void {
  if (!items.length) return;
  const ids = items.map((i) => i.node.id);
  const cur = state.focusId ? ids.indexOf(state.focusId) : -1;
  let next = cur < 0 ? (delta > 0 ? 0 : ids.length - 1) : Math.max(0, Math.min(ids.length - 1, cur + delta));
  showItem(next);
  if (extend && !state.anchorId) state.anchorId = ids[Math.max(cur, 0)];
  focusItem(ids[next], { extend });
}

function selectAll(): void {
  state.selection = new Set(items.map((i) => i.node.id));
  notify();
}

function clearSelection(): void {
  state.selection.clear();
  state.focusId = null;
  notify();
}

/** Ids an action should apply to: the selection, or the focused item. */
function targetIds(): string[] {
  if (state.selection.size) return selectedIds();
  return state.focusId ? [state.focusId] : [];
}

// ---------------------------------------------------------------------------
// Collections: create / rename / delete / menus
// ---------------------------------------------------------------------------

async function newCollection(parentId: string | null = null): Promise<void> {
  const name = await promptDialog(parentId ? tr("New sub-collection") : tr("New collection"), tr("Name"), "", { confirm: tr("Create"), placeholder: tr("e.g. Reading list") });
  if (!name) return;
  const f = addFolder(parentId, name);
  setView({ kind: "collection", id: f.id });
}

async function renameCollection(id: string): Promise<void> {
  const node = getNode(id);
  if (!node) return;
  const name = await promptDialog(tr("Rename collection"), tr("Name"), node.title, { confirm: tr("Rename") });
  if (name) updateNode(id, { title: name }, tr("Rename collection"));
}

async function deleteFolder(id: string): Promise<void> {
  const node = getNode(id);
  if (!node) return;
  const n = deepCount(node);
  if (state.settings.confirmFolderDelete && n > 0) {
    const ok = await confirmDialog(tr("Delete collection"), trn(n, "Move “{1}” and its {0} bookmark to the trash?", "Move “{1}” and its {0} bookmarks to the trash?", node.title), { confirm: tr("Move to trash"), danger: true });
    if (!ok) return;
  }
  trashWithUndo([id]);
}

function mergeWithToast(id: string, into: string): void {
  const [from, target] = [getNode(id)?.title, getNode(into)?.title];
  if (mergeFolder(id, into)) toast(tr("Merged “{0}” into “{1}”", from, target), { label: tr("Undo"), run: () => undo() });
}

function showFolderMenu(id: string, anchor: HTMLElement | { x: number; y: number }): void {
  const node = getNode(id);
  if (!node) return;
  const entries: MenuEntry[] = [
    { label: tr("Open"), icon: I.ICON_FOLDER_OPEN, run: () => setView({ kind: "collection", id }) },
    { label: tr("Add bookmark here"), icon: I.ICON_PLUS, run: () => openAddDialog(id) },
    { label: tr("New sub-collection"), icon: I.ICON_FOLDER, run: () => void newCollection(id) },
    "separator",
    { label: tr("Rename"), hint: "F2", run: () => renameInPlace(id) },
    { label: tr("Merge into…"), icon: I.ICON_MOVE, run: () => mergeDialog(node, (into) => mergeWithToast(id, into)) },
    { label: tr("Edit details"), run: () => ((state.focusId = id), (state.inspectorOpen = true), notify()) },
    { label: tr("Sort by name"), icon: I.ICON_SORT, run: () => sortFolder(id, "title") },
    { label: tr("Sort by newest"), run: () => sortFolder(id, "newest") },
    { label: tr("Sort by site"), run: () => sortFolder(id, "domain") },
    ...(hasOwnLook({ kind: "collection", id }) ? [{ label: tr("Use the usual layout and order"), run: () => resetLook({ kind: "collection", id }) }] : []),
    "separator",
    { label: tr("Open all links"), icon: I.ICON_OPEN, run: () => void openBookmarks(allBookmarks(node.children).map((i) => i.node.id)) },
    { label: tr("Fetch missing details"), icon: I.ICON_REFRESH, run: () => void refreshMetadata(allBookmarks(node.children).map((i) => i.node.id), false) },
    { label: tr("Check links"), icon: I.ICON_BROKEN, run: () => void checkLinksFor(allBookmarks(node.children).map((i) => i.node.id)) },
    { label: tr("Export…"), icon: I.ICON_EXPORT, run: () => exportDialog(id, node.title) },
    "separator",
    { label: tr("Delete"), icon: I.ICON_TRASH, danger: true, run: () => void deleteFolder(id) },
  ];
  if (anchor instanceof HTMLElement) showMenuAt(anchor, entries);
  else showMenu(entries, anchor.x, anchor.y);
}

function showTagMenu(tag: string, x: number, y: number): void {
  showMenu(
    [
      { label: tr("Show #{0}", tag), icon: I.ICON_TAG, run: () => setView({ kind: "tag", tag }) },
      {
        label: tr("Rename…"),
        run: async () => {
          const name = await promptDialog(tr("Rename tag"), tr("New name (an existing tag name merges them)"), tag, { confirm: tr("Rename"), suggestions: [...tagsNow().keys()] });
          if (name) renameTag(tag, name);
        },
      },
      {
        label: tr("Delete tag"),
        icon: I.ICON_TRASH,
        danger: true,
        run: async () => {
          if (await confirmDialog(tr("Delete tag"), tr("Remove #{0} from every bookmark? The bookmarks themselves stay.", tag), { confirm: tr("Delete tag"), danger: true })) deleteTag(tag);
        },
      },
    ],
    x,
    y,
  );
}

function showItemMenu(id: string, x: number, y: number): void {
  // A phone shows what the menu is about by itself, and marks nothing.
  const alone = phoneLayout() && !state.selection.has(id);
  if (!alone && !state.selection.has(id)) focusItem(id);
  const ids = alone ? [id] : targetIds();
  const node = getNode(id);
  if (!node) return;
  if (isInTrash(id)) {
    showMenu(
      [
        { label: tr("Restore"), icon: I.ICON_RESTORE, run: () => restoreFromTrash(ids) },
        { label: tr("Delete permanently"), icon: I.ICON_TRASH, danger: true, run: () => void deleteForeverConfirm(ids) },
      ],
      x,
      y,
    );
    return;
  }
  const many = ids.length > 1;
  const parent = findById(state.lib.forest, id)?.parentNode;
  showMenu(
    [
      ...(many ? [{ heading: tr("{0} selected", ids.length) }] : []),
      ...(phoneLayout() && !many
        ? [
            { label: tr("Details"), icon: I.ICON_NOTE, run: () => showDetails(id) },
            { label: tr("Select"), icon: I.ICON_CHECK, run: () => startSelecting(id) },
          ]
        : []),
      { label: many ? tr("Open all") : tr("Open"), icon: I.ICON_OPEN, hint: "Enter", run: () => void openBookmarks(ids) },
      { label: many ? tr("Copy links") : tr("Copy link"), icon: I.ICON_COPY, run: () => copyLinks(ids) },
      ...(!many && state.view.kind !== "collection"
        ? [{ label: parent ? tr("Show in “{0}”", parent.title) : tr("Show in Unsorted"), icon: I.ICON_FOLDER_OPEN, run: () => revealInCollection(id) }]
        : []),
      "separator",
      {
        label: ids.every((i) => getNode(i)?.favorite) ? tr("Remove from favorites") : tr("Add to favorites"),
        icon: I.ICON_STAR,
        hint: "F",
        run: () => setFavorite(ids, !ids.every((i) => getNode(i)?.favorite)),
      },
      { label: tr("Add tags…"), icon: I.ICON_TAG, hint: "T", run: () => void tagDialog(ids) },
      ...(ids.some((i) => getNode(i)?.tags?.length) ? [{ label: tr("Remove a tag…"), run: () => untagMenu(ids, x, y) }] : []),
      { label: tr("Move to…"), icon: I.ICON_MOVE, hint: "M", run: () => moveDialog(ids.length, (f) => moveWithToast(ids, f)) },
      ...(!many ? [{ label: tr("Edit title"), hint: "E", run: () => editTitle(id) }] : []),
      "separator",
      ...(!many && (node.archivedAt || canView(node)) ? [{ label: canView(node) ? tr("Read and highlight") : tr("Read saved copy"), icon: I.ICON_READER, hint: "R", run: () => void openReader(id) }] : []),
      ...(!many && node.file ? [{ label: tr("Open in another app"), icon: I.ICON_OPEN, run: () => void openStoredFile(node.file!) }] : []),
      ...(!many && isWebUrl(node.url) && !node.file ? [{ label: tr("View exact copy"), icon: I.ICON_READER, run: () => void openExact(id) }] : []),
      { label: many ? tr("Save copies of pages") : node.archivedAt ? tr("Save a new copy") : tr("Save a copy of the page"), icon: I.ICON_READER, run: () => void archiveMany(ids) },
      ...(!many && isWebUrl(node.url) ? [{ label: tr("Find in the Wayback Machine"), icon: I.ICON_CLOCK, run: () => void openLink(`https://web.archive.org/web/${node.url}`) }] : []),
      { label: tr("Remind me…"), icon: I.ICON_BELL, run: () => reminderDialog(ids) },
      { label: tr("Refresh details"), icon: I.ICON_REFRESH, run: () => void refreshMetadata(ids) },
      { label: many ? tr("Check links") : tr("Check link"), icon: I.ICON_BROKEN, run: () => void checkLinksFor(ids) },
      { label: many ? tr("Export these…") : tr("Export…"), icon: I.ICON_EXPORT, run: () => exportDialog(null, undefined, ids) },
      "separator",
      { label: tr("Delete"), icon: I.ICON_TRASH, hint: "Del", danger: true, run: () => trashWithUndo(ids) },
    ],
    x,
    y,
  );
}

function revealInCollection(id: string): void {
  const parent = findById(state.lib.forest, id)?.parentNode;
  setView(parent ? { kind: "collection", id: parent.id } : { kind: "unsorted" });
  if (state.query) {
    $<HTMLInputElement>("#search").value = "";
    setQuery("");
    syncSearchClear();
  }
  requestAnimationFrame(() => focusItem(id));
}

function showDetails(id: string): void {
  detailsOpen = true;
  focusItem(id);
  $("#inspector-pane").scrollTop = 0;
}

function closeDetails(): void {
  detailsOpen = false;
  if (selecting) notify();
  else clearSelection(); // nothing left to point at in the list
}

function startSelecting(id: string): void {
  selecting = true;
  state.selection = new Set([id]);
  state.anchorId = id;
  notify();
}

function editTitle(id: string): void {
  if (phoneLayout()) detailsOpen = true;
  else state.inspectorOpen = true;
  state.focusId = id;
  notify();
  requestAnimationFrame(() => {
    const el = document.querySelector<HTMLTextAreaElement>('#inspector [name="title"]') ?? document.querySelector<HTMLInputElement>("#inspector input");
    el?.focus();
    el?.select();
  });
}

function openAddDialog(folderId: string | null = currentFolderId(), url = "", title = ""): void {
  addBookmarkDialog(
    folderId,
    (n) => {
      toast(tr("Bookmark saved"), { label: tr("Undo"), run: () => undo() });
      const parent = findById(state.lib.forest, n.id)?.parentNode;
      const inView = items.some((i) => i.node.id === n.id) || (state.view.kind === "collection" && parent?.id === state.view.id) || state.view.kind === "all";
      if (inView && !phoneLayout()) requestAnimationFrame(() => focusItem(n.id));
      if (state.settings.autoFetch && isTauri() && !n.excerpt) void enrich(n.id);
      void keepCopy(n.id);
    },
    url,
    title,
  );
}

// ---------------------------------------------------------------------------
// Event wiring — sidebar
// ---------------------------------------------------------------------------

let lastClickId: string | null = null;
let lastClickTime = 0;

// Any click elsewhere, or a key press, breaks a double-click sequence (so a
// quick click on another control followed by a click on the same row can never
// be mistaken for a double-click).
if (typeof document !== "undefined") {
  document.addEventListener(
    "click",
    (e) => {
      const t = e.target as HTMLElement;
      const id = t.closest<HTMLElement>("#items .item[data-id], #tree .row[data-id]")?.dataset.id;
      if (id !== lastClickId) lastClickId = null;
    },
    true,
  );
  document.addEventListener("keydown", () => (lastClickId = null), true);
}

function isDoubleClick(id: string): boolean {
  const t = Date.now();
  const dbl = lastClickId === id && t - lastClickTime < DOUBLE_CLICK_MS;
  lastClickId = id;
  lastClickTime = dbl ? 0 : t;
  return dbl;
}

function bindSidebar(): void {
  const side = $("#sidebar");
  side.addEventListener("click", (e) => {
    if (suppressClick) {
      suppressClick = false;
      return;
    }
    const t = e.target as HTMLElement;
    if (t.closest("#btn-new-collection")) return void newCollection(null);
    if (t.closest("#tags-heading")) {
      tagsCollapsed = !tagsCollapsed;
      localStorage.setItem("leaflet.tagsCollapsed", tagsCollapsed ? "1" : "0");
      return notify();
    }
    const smart = t.closest<HTMLElement>("[data-view]");
    if (smart) return setView({ kind: smart.dataset.view as SmartView });
    const search = t.closest<HTMLElement>("[data-search]");
    if (search) return setView({ kind: "search", id: search.dataset.search! });
    const twisty = t.closest(".tag-twisty")?.closest<HTMLElement>("[data-tag]");
    if (twisty) {
      const name = twisty.dataset.tag!;
      if (!collapsedTags.delete(name)) collapsedTags.add(name);
      localStorage.setItem("leaflet.closedTags", JSON.stringify([...collapsedTags]));
      return notify();
    }
    const tag = t.closest<HTMLElement>("[data-tag]");
    if (tag) return setView({ kind: "tag", tag: tag.dataset.tag! });
    const row = t.closest<HTMLElement>(".row[data-id]");
    if (!row) return;
    const id = row.dataset.id!;
    if (t.closest(".twisty")) {
      if (state.expanded.has(id)) state.expanded.delete(id);
      else state.expanded.add(id);
      saveUiPrefs();
      return notify();
    }
    if (isDoubleClick(id)) {
      renameInPlace(id);
      return;
    }
    setView({ kind: "collection", id });
  });
  side.addEventListener("contextmenu", (e) => {
    const t = e.target as HTMLElement;
    const row = t.closest<HTMLElement>(".row[data-id]");
    const tag = t.closest<HTMLElement>("[data-tag]");
    const smart = t.closest<HTMLElement>("[data-view]");
    const search = t.closest<HTMLElement>("[data-search]");
    if (search) {
      e.preventDefault();
      showMenu(
        [
          { label: tr("Edit search"), icon: I.ICON_SEARCH, run: () => searchFor(state.lib.searches?.find((s) => s.id === search.dataset.search)?.query ?? "") },
          { label: tr("Delete saved search"), icon: I.ICON_TRASH, danger: true, run: () => deleteSearch(search.dataset.search!) },
        ],
        e.clientX,
        e.clientY,
      );
    } else if (row) {
      e.preventDefault();
      showFolderMenu(row.dataset.id!, { x: e.clientX, y: e.clientY });
    } else if (tag) {
      e.preventDefault();
      showTagMenu(tag.dataset.tag!, e.clientX, e.clientY);
    } else if (smart?.dataset.view === "trash") {
      e.preventDefault();
      showMenu([{ label: tr("Empty trash"), icon: I.ICON_TRASH, danger: true, disabled: !state.lib.trash.length, run: () => emptyTrash() }], e.clientX, e.clientY);
    } else {
      e.preventDefault();
      showMenu([{ label: tr("New collection"), icon: I.ICON_PLUS, run: () => void newCollection(null) }], e.clientX, e.clientY);
    }
  });
  side.addEventListener("mousedown", () => (treeKeys = false));
  document.addEventListener("keydown", (e) => e.key === "Tab" && (treeKeys = true), true);
  side.addEventListener("keydown", (e) => {
    const t = e.target as HTMLElement;
    if (treeKeys && t.matches("#tree .row[data-id]")) return treeKeydown(e, t);
    if (e.key === "Enter" || e.key === " ") {
      if (t.matches("[data-view], [data-tag], [data-search], #tags-heading")) {
        e.preventDefault();
        t.click();
      }
    }
  });
}

// ---------------------------------------------------------------------------
// Panel widths
// ---------------------------------------------------------------------------

const PANEL_LIMITS = { sidebar: [170, 520], inspector: [260, 680] } as const;
type Panel = keyof typeof PANEL_LIMITS;

function applyPanels(): void {
  for (const p of Object.keys(PANEL_LIMITS) as Panel[]) {
    const w = state.panels[p];
    if (w) $(".content").style.setProperty(`--${p}-w`, `${w}px`);
    else $(".content").style.removeProperty(`--${p}-w`);
  }
}

function bindResizers(): void {
  for (const bar of document.querySelectorAll<HTMLElement>(".resizer")) {
    const panel = bar.dataset.panel as Panel;
    const other = panel === "sidebar" ? "#inspector-pane" : "#sidebar";
    const el = $(panel === "sidebar" ? "#sidebar" : "#inspector-pane");
    const resize = (width: number) => {
      const [min, max] = PANEL_LIMITS[panel];
      // Always leave room for the bookmarks between the panels.
      const room = $(".content").clientWidth - $(other).offsetWidth - 320;
      state.panels[panel] = Math.round(Math.max(min, Math.min(width, max, room)));
      applyPanels();
    };
    bar.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      bar.setPointerCapture(e.pointerId);
      const [x, width] = [e.clientX, el.offsetWidth];
      const move = (m: PointerEvent) => resize(width + (panel === "sidebar" ? m.clientX - x : x - m.clientX));
      bar.classList.add("active");
      bar.addEventListener("pointermove", move);
      bar.addEventListener(
        "lostpointercapture",
        () => {
          bar.removeEventListener("pointermove", move);
          bar.classList.remove("active");
          saveUiPrefs();
        },
        { once: true },
      );
    });
    bar.addEventListener("dblclick", () => {
      delete state.panels[panel];
      applyPanels();
      saveUiPrefs();
    });
    bar.addEventListener("keydown", (e) => {
      if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
      e.preventDefault();
      resize(el.offsetWidth + ((e.key === "ArrowRight") === (panel === "sidebar") ? 16 : -16));
      saveUiPrefs();
    });
  }
  applyPanels();
}

// ---------------------------------------------------------------------------
// Event wiring — items
// ---------------------------------------------------------------------------

function bindItems(): void {
  const box = $("#items");
  box.addEventListener("click", (e) => {
    if (suppressClick) {
      suppressClick = false;
      return;
    }
    const t = e.target as HTMLElement;
    const tagEl = t.closest<HTMLElement>(".tag[data-tag]");
    if (tagEl) {
      e.stopPropagation();
      return setView({ kind: "tag", tag: tagEl.dataset.tag! });
    }
    const el = t.closest<HTMLElement>(".item[data-id]");
    if (!el) {
      if (t === box) clearSelection();
      return;
    }
    const id = el.dataset.id!;
    if (t.closest(".item-more")) {
      const r = t.getBoundingClientRect();
      return showItemMenu(id, r.left, r.bottom);
    }
    if (selecting) return focusItem(id, { toggle: true });
    if (phoneLayout()) {
      const node = getNode(id);
      if (isInTrash(id)) return showItemMenu(id, e.clientX, e.clientY);
      if (node?.type === "folder") return setView({ kind: "collection", id });
      return void openBookmarks([id]);
    }
    if (t.closest(".check")) return focusItem(id, { toggle: true });
    if (e.shiftKey) return focusItem(id, { extend: true });
    if (e.ctrlKey || e.metaKey) return focusItem(id, { toggle: true });
    if (isDoubleClick(id)) {
      const node = getNode(id);
      if (node?.type === "bookmark" && !isInTrash(id)) void openBookmarks([id]);
      else if (node?.type === "folder" && !isInTrash(id)) setView({ kind: "collection", id });
      return;
    }
    focusItem(id);
  });
  box.addEventListener("auxclick", (e) => {
    // Middle-click opens, like a browser.
    if (e.button !== 1) return;
    const el = (e.target as HTMLElement).closest<HTMLElement>(".item[data-id]");
    if (el && !isInTrash(el.dataset.id!)) {
      e.preventDefault();
      void openBookmarks([el.dataset.id!]);
    }
  });
  box.addEventListener("contextmenu", (e) => {
    const el = (e.target as HTMLElement).closest<HTMLElement>(".item[data-id]");
    e.preventDefault();
    if (el) showItemMenu(el.dataset.id!, e.clientX, e.clientY);
    else
      showMenu(
        [
          { label: tr("Add bookmark"), icon: I.ICON_PLUS, hint: "Ctrl+N", run: () => openAddDialog() },
          { label: tr("New collection"), icon: I.ICON_FOLDER, run: () => void newCollection(currentFolderId()) },
          { label: tr("Select all"), hint: "Ctrl+A", run: () => selectAll() },
        ],
        e.clientX,
        e.clientY,
      );
  });

  // Broken images → fall back to the content-type icon / placeholder.
  document.addEventListener(
    "error",
    (e) => {
      const img = e.target as HTMLElement;
      if (!(img instanceof HTMLImageElement)) return;
      if (img.classList.contains("favicon")) {
        const kind = img.dataset.fallback ?? "link";
        const span = h("span.kind-icon", { html: I.KIND_ICON[kind] ?? I.ICON_LINK });
        img.replaceWith(span);
      } else if (img.classList.contains("cover-img")) {
        const cover = img.closest(".cover");
        if (cover && state.layout === "moodboard") cover.remove();
        else if (cover) {
          cover.classList.add("placeholder");
          img.remove();
        }
      } else if (img.closest(".inspector-cover")) {
        img.closest(".inspector-cover")!.remove();
      } else if (img.classList.contains("add-cover")) img.remove();
    },
    true,
  );
}

// ---------------------------------------------------------------------------
// Drag & drop (mouse events + hit testing — reliable in WebKitGTK)
// ---------------------------------------------------------------------------

let pending: { ids: string[]; x: number; y: number; from: "tree" | "items" } | null = null;
let dragging: { ids: string[]; from: "tree" | "items" } | null = null;
let ghost: HTMLElement | null = null;
let dropEl: HTMLElement | null = null;
let suppressClick = false;

type DropTarget =
  | { kind: "tree"; el: HTMLElement; id: string; pos: DropPosition }
  | { kind: "item"; el: HTMLElement; id: string; pos: DropPosition }
  | { kind: "smart"; el: HTMLElement; view: SmartView }
  | { kind: "tag"; el: HTMLElement; tag: string }
  | { kind: "chip"; el: HTMLElement; id: string };

function clearDrop(): void {
  dropEl?.classList.remove("drop-before", "drop-inside", "drop-after", "drop-target");
  dropEl = null;
}

function hitTest(x: number, y: number): DropTarget | null {
  const el = document.elementFromPoint(x, y) as HTMLElement | null;
  if (!el || !dragging) return null;
  const draggingFolders = dragging.ids.some((id) => getNode(id)?.type === "folder");
  const row = el.closest<HTMLElement>("#tree .row[data-id]");
  if (row) {
    const rect = row.getBoundingClientRect();
    const rel = (y - rect.top) / rect.height;
    // Bookmarks can only go *into* collections; folders can be reordered.
    const pos: DropPosition = !draggingFolders ? "inside" : rel < 0.25 ? "before" : rel > 0.75 ? "after" : "inside";
    return { kind: "tree", el: row, id: row.dataset.id!, pos };
  }
  const chip = el.closest<HTMLElement>("[data-drop-folder]");
  if (chip) return { kind: "chip", el: chip, id: chip.dataset.dropFolder! };
  const smart = el.closest<HTMLElement>(".side-item[data-view]");
  if (smart) {
    const v = smart.dataset.view as SmartView;
    if (v === "trash" || (!draggingFolders && (v === "favorites" || v === "unsorted")) || (draggingFolders && v === "unsorted")) {
      return { kind: "smart", el: smart, view: v };
    }
    return null;
  }
  const tag = el.closest<HTMLElement>(".side-item[data-tag]");
  if (tag && !draggingFolders) return { kind: "tag", el: tag, tag: tag.dataset.tag! };
  const item = el.closest<HTMLElement>("#items .item[data-id]");
  if (item && dragging.from === "items" && state.sort === "manual" && (state.view.kind === "collection" || state.view.kind === "unsorted") && !state.query) {
    const rect = item.getBoundingClientRect();
    const horizontal = state.layout === "cards" || state.layout === "moodboard";
    const rel = horizontal ? (x - rect.left) / rect.width : (y - rect.top) / rect.height;
    return { kind: "item", el: item, id: item.dataset.id!, pos: rel < 0.5 ? "before" : "after" };
  }
  return null;
}

function bindDragAndDrop(): void {
  document.addEventListener("mousedown", (e) => {
    if (e.button !== 0) return;
    const t = e.target as HTMLElement;
    if (t.closest(".twisty, input, textarea, select, button, .check, .tag")) return;
    const row = t.closest<HTMLElement>("#tree .row[data-id]");
    const item = t.closest<HTMLElement>("#items .item[data-id]");
    if (row) pending = { ids: [row.dataset.id!], x: e.clientX, y: e.clientY, from: "tree" };
    else if (item && !isInTrash(item.dataset.id!)) {
      const id = item.dataset.id!;
      const ids = state.selection.has(id) ? selectedIds() : [id];
      pending = { ids, x: e.clientX, y: e.clientY, from: "items" };
    }
  });

  document.addEventListener("mousemove", (e) => {
    if (!dragging) {
      if (!pending || Math.hypot(e.clientX - pending.x, e.clientY - pending.y) < DRAG_THRESHOLD) return;
      dragging = { ids: pending.ids, from: pending.from };
      pending = null;
      document.body.classList.add("is-dragging");
      const first = getNode(dragging.ids[0]);
      ghost = h("div.drag-ghost", { textContent: dragging.ids.length > 1 ? trn(dragging.ids.length, "{0} item", "{0} items") : first?.title ?? "" });
      document.body.append(ghost);
    }
    e.preventDefault();
    ghost!.style.transform = `translate(${e.clientX + 12}px, ${e.clientY + 8}px)`;
    const target = hitTest(e.clientX, e.clientY);
    clearDrop();
    if (!target || ("id" in target && dragging.ids.includes(target.id))) return;
    dropEl = target.el;
    if (target.kind === "tree" || target.kind === "item") target.el.classList.add(`drop-${target.pos}`);
    else target.el.classList.add("drop-target");
  });

  document.addEventListener("mouseup", (e) => {
    pending = null;
    if (!dragging) return;
    const { ids } = dragging;
    const target = hitTest(e.clientX, e.clientY);
    dragging = null;
    clearDrop();
    ghost?.remove();
    ghost = null;
    document.body.classList.remove("is-dragging");
    suppressClick = true;
    setTimeout(() => (suppressClick = false), 0);
    if (!target) return;
    switch (target.kind) {
      case "tree":
        if (ids.includes(target.id)) return;
        if (target.pos === "inside") moveWithToast(ids, target.id);
        else moveRelative(ids, target.id, target.pos);
        break;
      case "chip":
        moveWithToast(ids, target.id);
        break;
      case "item":
        if (!ids.includes(target.id)) moveRelative(ids, target.id, target.pos);
        break;
      case "smart":
        if (target.view === "trash") trashWithUndo(ids);
        else if (target.view === "favorites") setFavorite(ids, true);
        else if (target.view === "unsorted") moveWithToast(ids, null);
        break;
      case "tag":
        addTagsTo(ids, [target.tag]);
        toast(tr("Tagged #{0}", target.tag), { label: tr("Undo"), run: () => undo() });
        break;
    }
  });
}

/** Links / files dragged in from outside (browser, file manager). */
function bindExternalDrop(): void {
  const isExternal = (e: DragEvent) => !!e.dataTransfer && [...e.dataTransfer.types].some((t) => t === "Files" || t === "text/uri-list" || t === "text/plain");
  document.addEventListener("dragover", (e) => {
    if (!isExternal(e)) return;
    e.preventDefault();
    document.body.classList.add("drop-hover");
  });
  document.addEventListener("dragleave", (e) => {
    if (!e.relatedTarget) document.body.classList.remove("drop-hover");
  });
  document.addEventListener("drop", async (e) => {
    document.body.classList.remove("drop-hover");
    if (!e.dataTransfer) return;
    e.preventDefault();
    // Drop onto a sidebar collection → save there.
    const row = (e.target as HTMLElement).closest<HTMLElement>("#tree .row[data-id]");
    const folderId = row ? row.dataset.id! : currentFolderId();
    const files = [...e.dataTransfer.files];
    if (files.length) {
      for (const f of files) importText(await f.text(), f.name);
      return;
    }
    const text = e.dataTransfer.getData("text/uri-list") || e.dataTransfer.getData("text/plain");
    const urls = text.split(/\r?\n/).map((s) => s.trim()).filter((s) => s && !s.startsWith("#") && isWebUrl(s));
    if (urls.length) quickAddUrls(urls, folderId);
  });
}

// ---------------------------------------------------------------------------
// Toolbar & search
// ---------------------------------------------------------------------------

function syncSearchClear(): void {
  $("#btn-search-clear").hidden = !$<HTMLInputElement>("#search").value;
}

function bindToolbar(): void {
  const search = $<HTMLInputElement>("#search");
  let t: number | undefined;
  search.addEventListener("input", () => {
    syncSearchClear();
    window.clearTimeout(t);
    t = window.setTimeout(() => setQuery(search.value), 120);
  });
  search.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      e.preventDefault();
      if (search.value) {
        search.value = "";
        setQuery("");
        syncSearchClear();
      } else search.blur();
    } else if (e.key === "ArrowDown" || e.key === "Enter") {
      e.preventDefault();
      setQuery(search.value);
      if (phoneLayout()) return search.blur();
      $("#items").focus();
      requestAnimationFrame(() => moveFocus(1, false));
    }
  });
  $("#btn-search-clear").addEventListener("click", () => {
    search.value = "";
    setQuery("");
    syncSearchClear();
    search.focus();
  });
  $("#btn-search-help").addEventListener("click", (e) => {
    showMenuAt(e.currentTarget as HTMLElement, [
      { heading: tr("Search syntax — click to insert") },
      ...SEARCH_HELP.map(([syntax, desc]) => ({
        label: syntax,
        hint: desc,
        run: () => {
          const example = syntax.split(/\s{2,}/)[0].replace(/[“”]/g, '"');
          search.value = (search.value ? search.value + " " : "") + example;
          setQuery(search.value);
          syncSearchClear();
          search.focus();
        },
      })),
    ]);
  });

  const on = (id: string, fn: (e: MouseEvent) => void) => $(id).addEventListener("click", fn);
  on("#btn-add", (e) =>
    showMenuAt(e.currentTarget as HTMLElement, [
      { label: tr("Add bookmark…"), icon: I.ICON_LINK, hint: "Ctrl+N", run: () => openAddDialog() },
      { label: tr("New collection…"), icon: I.ICON_FOLDER, hint: "Ctrl+Shift+N", run: () => void newCollection(currentFolderId()) },
      { label: tr("Add files…"), icon: I.ICON_IMPORT, run: () => void addFiles(currentFolderId()), disabled: !isTauri() },
      { label: tr("Paste links from clipboard"), icon: I.ICON_COPY, hint: "Ctrl+V", run: () => void pasteLinks() },
    ]),
  );
  on("#btn-menu", () => openDrawer(true));
  on("#scrim", () => openDrawer(false));
  on("#btn-close-details", closeDetails);
  // Buttons that don't fit on a phone, in one menu.
  on("#btn-more", (e) => {
    const more = e.currentTarget as HTMLElement;
    showMenuAt(more, [
      { label: canUndo() ? tr("Undo {0}", undoLabel()) : tr("Undo"), icon: I.ICON_UNDO, disabled: !canUndo(), run: () => doUndo() },
      { label: canRedo() ? tr("Redo {0}", redoLabel()) : tr("Redo"), icon: I.ICON_REDO, disabled: !canRedo(), run: () => doRedo() },
      "separator",
      { label: tr("Import bookmarks…"), icon: I.ICON_IMPORT, run: () => void importFromFile() },
      { label: tr("Export library…"), icon: I.ICON_EXPORT, run: () => exportDialog() },
      { label: tr("Tools…"), icon: I.ICON_TOOLS, run: () => showMenuAt(more, toolsMenu()) },
      "separator",
      { label: tr("Settings"), icon: I.ICON_SETTINGS, run: () => void settingsDialog(appearanceHooks) },
      { label: tr("Take the tour"), icon: I.ICON_LEAF, run: () => showTutorial(tutorialHooks()) },
      { label: tr("Project on GitHub"), icon: I.ICON_OPEN, run: () => void openLink("https://github.com/VanguardArts/Leaflet") },
    ]);
  });
  on("#btn-undo", () => doUndo());
  on("#btn-redo", () => doRedo());
  on("#btn-import", (e) =>
    showMenuAt(e.currentTarget as HTMLElement, [
      { label: tr("Import file into a new collection…"), icon: I.ICON_IMPORT, hint: "Ctrl+I", run: () => void importFromFile() },
      { label: tr("Open & link a bookmarks.html…"), icon: I.ICON_FOLDER_OPEN, hint: "Ctrl+O", run: () => void openAndLinkFile() },
      { heading: tr("Reads browser exports, Raindrop, Pocket, Pinboard, Instapaper, Readwise Reader, Evernote, Toby, and most CSV, JSON and text lists") },
    ]),
  );
  on("#btn-export", (e) =>
    showMenuAt(e.currentTarget as HTMLElement, [
      { label: tr("Export library…"), icon: I.ICON_EXPORT, hint: "Ctrl+E", run: () => exportDialog() },
      { label: state.linkedFile ? tr("Save to linked file") : tr("Save as bookmarks.html…"), icon: I.ICON_IMPORT, hint: "Ctrl+S", run: () => void saveToLinkedFile() },
      ...(state.linkedFile
        ? [
            { label: tr("Save to a different file…"), run: () => void saveToLinkedFile(true) },
            { label: tr("Unlink file"), run: () => ((state.linkedFile = null), localStorage.removeItem("leaflet.linkedFile"), notify()) },
          ]
        : []),
    ]),
  );
  on("#btn-tools", (e) => showMenuAt(e.currentTarget as HTMLElement, toolsMenu()));
  on("#btn-palette", () => openPalette());
  on("#btn-theme", () => setTheme(theme === "dark" ? "light" : "dark"));
  on("#btn-update", () => updateDialog());
  on("#btn-settings", () => void settingsDialog(appearanceHooks));
  on("#btn-help", (e) =>
    showMenuAt(e.currentTarget as HTMLElement, [
      { label: tr("Take the tour"), icon: I.ICON_LEAF, run: () => showTutorial(tutorialHooks()) },
      { label: tr("Keyboard shortcuts"), icon: I.ICON_COMMAND, hint: "?", run: () => shortcutsDialog() },
      { label: tr("Project on GitHub"), icon: I.ICON_OPEN, run: () => void openLink("https://github.com/VanguardArts/Leaflet") },
    ]),
  );
}

function toolsMenu(): MenuEntry[] {
  const allIds = () => allBookmarks(state.lib.forest).map((i) => i.node.id);
  return [
    { label: tr("Fetch missing page details"), icon: I.ICON_REFRESH, run: () => void refreshMetadata(idsMissingMetadata(), false), disabled: !isTauri() },
    { label: tr("Check all links"), icon: I.ICON_BROKEN, run: () => void checkLinksFor(allIds()), disabled: !isTauri() },
    {
      label: tr("Merge duplicate links"),
      icon: I.ICON_DUPES,
      run: () => {
        const n = mergeDuplicates();
        toast(n ? trn(n, "Merged {0} duplicate", "Merged {0} duplicates") : tr("No duplicates found"), n ? { label: tr("Undo"), run: () => undo() } : undefined);
      },
    },
    { label: tr("Save copies of all pages"), icon: I.ICON_READER, run: () => void archiveMany(idsWithoutCopy()), disabled: !isTauri() },
    { label: tr("Find duplicates"), icon: I.ICON_DUPES, run: () => setView({ kind: "duplicates" }) },
    "separator",
    { label: tr("Expand all collections"), run: () => expandAll(true) },
    { label: tr("Collapse all collections"), run: () => expandAll(false) },
    { label: tr("Sort all collections by name"), icon: I.ICON_SORT, run: () => sortAllFolders() },
    {
      label: tr("Delete empty collections"),
      icon: I.ICON_TRASH,
      run: () => {
        const n = trashEmptyFolders();
        toast(n ? trn(n, "Moved {0} empty collection to the trash", "Moved {0} empty collections to the trash") : tr("No empty collections"), n ? { label: tr("Undo"), run: () => undo() } : undefined);
      },
    },
  ];
}

function expandAll(open: boolean): void {
  state.expanded.clear();
  if (open) for (const { node } of allFolders()) state.expanded.add(node.id);
  saveUiPrefs();
  notify();
}

function allFolders(): { node: Node; path: Node[] }[] {
  const out: { node: Node; path: Node[] }[] = [];
  const walkF = (nodes: Node[], path: Node[]) => {
    for (const n of nodes) if (n.type === "folder") {
      out.push({ node: n, path });
      walkF(n.children, [...path, n]);
    }
  };
  walkF(state.lib.forest, []);
  return out;
}

function doUndo(): void {
  const label = undo();
  toast(label ? tr("Undid: {0}", label) : tr("Nothing to undo"), undefined, 2000);
}

function doRedo(): void {
  const label = redo();
  toast(label ? tr("Redid: {0}", label) : tr("Nothing to redo"), undefined, 2000);
}

async function pasteLinks(): Promise<void> {
  try {
    const text = await navigator.clipboard.readText();
    const urls = text.split(/\s+/).filter(isWebUrl);
    if (urls.length) quickAddUrls(urls, currentFolderId());
    else toast(tr("No links on the clipboard"));
  } catch {
    toast(tr("Clipboard unavailable — press Ctrl+V instead"));
  }
}

// ---------------------------------------------------------------------------
// Command palette
// ---------------------------------------------------------------------------

function openPalette(): void {
  commandPalette((q) => {
    const cmds: Command[] = [
      { group: tr("Actions"), label: tr("Add bookmark"), icon: I.ICON_PLUS, hint: "Ctrl+N", run: () => openAddDialog() },
      { group: tr("Actions"), label: tr("New collection"), icon: I.ICON_FOLDER, hint: "Ctrl+Shift+N", run: () => void newCollection(currentFolderId()) },
      { group: tr("Actions"), label: tr("Import bookmarks"), icon: I.ICON_IMPORT, keywords: "html csv json pocket raindrop pinboard evernote instapaper toby omnivore", run: () => void importFromFile() },
      { group: tr("Actions"), label: tr("Export library"), icon: I.ICON_EXPORT, keywords: "backup html csv markdown json", run: () => exportDialog() },
      { group: tr("Actions"), label: tr("Open & link bookmarks file"), icon: I.ICON_FOLDER_OPEN, run: () => void openAndLinkFile() },
      { group: tr("Actions"), label: tr("Check all links"), icon: I.ICON_BROKEN, keywords: "broken dead", run: () => void checkLinksFor(allBookmarks(state.lib.forest).map((i) => i.node.id)) },
      { group: tr("Actions"), label: tr("Fetch missing page details"), icon: I.ICON_REFRESH, keywords: "metadata covers titles", run: () => void refreshMetadata(idsMissingMetadata(), false) },
      { group: tr("Actions"), label: tr("Save copies of all pages"), icon: I.ICON_READER, keywords: "archive offline reader permanent", run: () => void archiveMany(idsWithoutCopy()) },
      { group: tr("Actions"), label: tr("Add files"), icon: I.ICON_IMPORT, keywords: "pdf upload image book", run: () => void addFiles(currentFolderId()) },
      { group: tr("Actions"), label: tr("Get the browser extension"), icon: I.ICON_OPEN, keywords: "chrome firefox edge brave connect", run: () => void openLink(EXTENSION_HELP) },
      { group: tr("Actions"), label: tr("Merge duplicate links"), icon: I.ICON_DUPES, run: () => mergeDuplicates() },
      { group: tr("Actions"), label: theme === "dark" ? tr("Switch to light theme") : tr("Switch to dark theme"), icon: theme === "dark" ? I.ICON_SUN : I.ICON_MOON, run: () => setTheme(theme === "dark" ? "light" : "dark") },
      { group: tr("Actions"), label: tr("Check for updates"), icon: I.ICON_REFRESH, keywords: "upgrade version new release", run: () => void checkForUpdates() },
      { group: tr("Actions"), label: tr("Settings"), icon: I.ICON_SETTINGS, hint: "Ctrl+,", run: () => void settingsDialog(appearanceHooks) },
      { group: tr("Actions"), label: tr("Keyboard shortcuts"), icon: I.ICON_COMMAND, run: () => shortcutsDialog() },
      { group: tr("Actions"), label: tr("Take the tour"), icon: I.ICON_LEAF, run: () => showTutorial(tutorialHooks()) },
      ...LAYOUTS.map((l, i) => ({ group: tr("Layout"), label: tr("{0} layout", l.label), icon: l.icon, hint: String(i + 1), run: () => setLayout(l.id) })),
      ...SMART_VIEWS.map((s) => ({ group: tr("Go to"), label: s.label, icon: SMART_ICONS[s.kind], run: () => setView({ kind: s.kind }) })),
      ...allFolders().map(({ node, path }) => ({
        group: tr("Collections"),
        label: [...path.map((p) => p.title), node.title].join(" / "),
        icon: I.ICON_FOLDER,
        run: () => setView({ kind: "collection", id: node.id }),
      })),
      ...[...tagsNow()].map(([t, c]) => ({ group: tr("Tags"), label: `#${t}`, icon: I.ICON_TAG, hint: String(c), run: () => setView({ kind: "tag", tag: t }) })),
    ];
    if (q.length >= 2) {
      const hits = allBookmarks(state.lib.forest)
        .filter((i) => i.node.title.toLowerCase().includes(q) || i.node.url.toLowerCase().includes(q))
        .slice(0, 25);
      for (const { node } of hits) {
        cmds.push({ group: tr("Bookmarks"), label: node.title, keywords: node.url, icon: I.ICON_LINK, hint: domainOf(node.url), run: () => revealInCollection(node.id) });
      }
    }
    return cmds;
  });
}

// ---------------------------------------------------------------------------
// Keyboard
// ---------------------------------------------------------------------------

function isEditable(el: EventTarget | null): boolean {
  return el instanceof HTMLElement && (el.matches("input, textarea, select") || el.isContentEditable);
}

function bindKeyboard(): void {
  document.addEventListener("keydown", (e) => {
    if (document.querySelector(".modal-backdrop, .tutorial-backdrop")) return;
    const mod = e.ctrlKey || e.metaKey;
    const key = e.key.toLowerCase();
    const editing = isEditable(e.target);

    if (mod) {
      const handled = (fn: () => void) => {
        e.preventDefault();
        fn();
      };
      if (key === "k") return handled(openPalette);
      if (key === "f") return handled(() => $<HTMLInputElement>("#search").select());
      if (key === "n" && e.shiftKey) return handled(() => void newCollection(currentFolderId()));
      if (key === "n") return handled(() => openAddDialog());
      if (key === "s") return handled(() => void saveToLinkedFile());
      if (key === "o") return handled(() => void openAndLinkFile());
      if (key === "i") return handled(() => void importFromFile());
      if (key === "e") return handled(() => exportDialog());
      if (key === ",") return handled(() => void settingsDialog(appearanceHooks));
      if (editing) return; // let text fields keep their own undo/select-all
      if ((key === "z" && e.shiftKey) || key === "y") return handled(doRedo);
      if (key === "z") return handled(doUndo);
      if (key === "a") return handled(selectAll);
      return;
    }
    if (editing) return;

    const ids = targetIds();
    switch (e.key) {
      case "/":
        e.preventDefault();
        $<HTMLInputElement>("#search").select();
        break;
      case "?":
        shortcutsDialog();
        break;
      case "ArrowDown":
      case "j":
        e.preventDefault();
        moveFocus(1, e.shiftKey);
        break;
      case "ArrowUp":
      case "k":
        e.preventDefault();
        moveFocus(-1, e.shiftKey);
        break;
      case "Home":
        e.preventDefault();
        if (items.length) focusItem(items[0].node.id);
        break;
      case "End":
        e.preventDefault();
        if (items.length) {
          showItem(items.length - 1);
          focusItem(items[items.length - 1].node.id);
        }
        break;
      case "Enter":
        if (ids.length && state.view.kind !== "trash") {
          e.preventDefault();
          void openBookmarks(ids);
        }
        break;
      case "Escape":
        if (state.selection.size || state.focusId) clearSelection();
        else if (state.query) searchFor("");
        break;
      case "Delete":
      case "Backspace":
        if (ids.length) {
          e.preventDefault();
          if (state.view.kind === "trash") void deleteForeverConfirm(ids);
          else trashWithUndo(ids);
        }
        break;
      case "F2":
      case "e":
        if (ids.length === 1) {
          e.preventDefault();
          editTitle(ids[0]);
        } else if (e.key === "F2" && state.view.kind === "collection") renameInPlace(state.view.id);
        break;
      case "f":
        if (ids.length) setFavorite(ids, !ids.every((id) => getNode(id)?.favorite));
        break;
      case "r":
        if (ids.length === 1) void openReader(ids[0]);
        break;
      case "t":
        if (ids.length) {
          e.preventDefault();
          void tagDialog(ids);
        }
        break;
      case "m":
        if (ids.length) {
          e.preventDefault();
          moveDialog(ids.length, (f) => moveWithToast(ids, f));
        }
        break;
      case "1":
      case "2":
      case "3":
      case "4":
        setLayout(LAYOUTS[Number(e.key) - 1].id);
        break;
    }
  });

  // Paste links anywhere (outside text fields) to save them.
  document.addEventListener("paste", (e) => {
    if (isEditable(e.target) || document.querySelector(".modal-backdrop")) return;
    const text = e.clipboardData?.getData("text") ?? "";
    const urls = text.split(/\s+/).filter(isWebUrl);
    if (!urls.length) return;
    e.preventDefault();
    if (urls.length === 1) openAddDialog(currentFolderId(), urls[0]);
    else quickAddUrls(urls, currentFolderId());
  });
}

// ---------------------------------------------------------------------------
// Tutorial hooks
// ---------------------------------------------------------------------------

function tutorialHooks(): TutorialHooks {
  return {
    isEmpty: () => state.lib.forest.length === 0,
    loadSample: () => {
      const parsed = parseNetscape(defaultBookmarksHtml);
      if (!parsed.length) return;
      importForest(parsed, "replace", tr("sample bookmarks"));
      notify();
    },
    startEmpty: () => notify(),
  };
}

/** The back button, once nothing is open in front of the list. */
function goBack(): boolean {
  if (detailsOpen) closeDetails();
  else if (state.selection.size) clearSelection();
  else if (state.query) {
    $<HTMLInputElement>("#search").value = "";
    setQuery("");
    syncSearchClear();
  } else if (state.view.kind === "collection") {
    const path = pathTo(state.lib.forest, state.view.id) ?? [];
    const parent = path[path.length - 2];
    setView(parent ? { kind: "collection", id: parent.id } : { kind: "all" });
  } else if (state.view.kind !== "all") setView({ kind: "all" });
  else return false;
  return true;
}

// ---------------------------------------------------------------------------
// Init
// ---------------------------------------------------------------------------

async function init(): Promise<void> {
  buildShell();
  applyAppearance();
  bindSidebar();
  bindResizers();
  bindItems();
  bindToolbar();
  bindKeyboard();
  bindDragAndDrop();
  bindExternalDrop();
  subscribe(render);
  setFileSyncHook(syncLinkedFile);

  await loadLibrary();
  // Fall back gracefully if the remembered view no longer exists.
  if (state.view.kind === "collection" && !findById(state.lib.forest, state.view.id)) state.view = { kind: "all" };
  if (state.view.kind === "tag" && !tagTotalsNow().has(state.view.tag)) state.view = { kind: "all" };
  if (state.view.kind === "search" && !savedSearch(state.lib, state.view.id)) state.view = { kind: "all" };
  render();

  window.addEventListener("beforeunload", () => void persistNow());
  // Android may end an app that is out of sight without telling it.
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) void persistNow();
  });
  const fitSearch = () => ($<HTMLInputElement>("#search").placeholder = phoneLayout() ? tr("Search") : tr("Search…  (#tag, site:, type:, is:favorite)"));
  fitSearch();
  onLayoutChange(() => {
    openDrawer(false);
    fitSearch();
    render();
  });
  initPhone({
    back: goBack,
    add: (url, title) => openAddDialog(currentFolderId(), url, title),
    files: (paths) => void storeFiles(paths, currentFolderId()),
    noLink: () => toast(tr("There is no link in what you shared.")),
  });
  initUpdates();
  initLinkChecks();
  setContentSearchHook(searchPages);
  void initBridge();
  window.setTimeout(() => void indexFiles(), 5000);
  initSync();
  initReminders((target) => (target === "reminders" ? setView({ kind: "reminders" }) : revealInCollection(target.id)));

  if (shouldShowOnboarding()) {
    if (state.lib.forest.length === 0) showTutorial(tutorialHooks());
    else markOnboardingSeen();
  }
}

if (typeof document !== "undefined") {
  void init();
}
