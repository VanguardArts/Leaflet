// Leaflet extension — menus, shortcuts, the address bar keyword, and the only
// place that talks to the app.

import { call, change, flushQueue, load, NotConnected, Offline, pair, store, type Info, type Saved } from "./api";
import { firefox, openPanel } from "./common";

type Tab = chrome.tabs.Tab;
const isWeb = (url?: string): url is string => /^https?:/i.test(url ?? "");

// ---- Reading and marking the page -------------------------------------------

interface PageDetails {
  title: string;
  excerpt: string;
  cover: string;
  icon: string;
  selection: string;
  html: string;
  /** The page shows what is said in its video. */
  transcript: boolean;
}

/** Runs inside the page. */
function readPage(withHtml: boolean, exact: boolean): PageDetails {
  const meta = (...names: string[]) => {
    for (const n of names) {
      const v = document.querySelector(`meta[property="${n}"],meta[name="${n}"]`)?.getAttribute("content")?.trim();
      if (v) return v;
    }
    return "";
  };
  const abs = (u: string) => {
    try {
      return u ? new URL(u, document.baseURI).href : "";
    } catch {
      return "";
    }
  };
  // What is said in a video: a transcript the user opened on YouTube, or the
  // captions that the page's own player has loaded.
  const spoken: string[] = [];
  for (const s of document.querySelectorAll<HTMLElement>("transcript-segment-view-model, ytd-transcript-segment-renderer")) {
    if (s.getClientRects().length) spoken.push((s.querySelector("span[role=text], .segment-text") ?? s).textContent ?? "");
  }
  if (!spoken.length) {
    for (const v of document.querySelectorAll("video, audio")) {
      const track = [...(v as HTMLMediaElement).textTracks].find((t) => /^(captions|subtitles)$/.test(t.kind) && t.cues?.length);
      for (const c of track?.cues ?? []) spoken.push(((c as VTTCue).text ?? "").replace(/<[^>]+>/g, ""));
    }
  }
  const lines = spoken.map((s) => s.replace(/\s+/g, " ").trim()).filter((s, i, all) => s && s !== all[i - 1]);
  let html = "";
  if (withHtml) {
    const copy = document.documentElement.cloneNode(true) as HTMLElement;
    if (exact) {
      // Rules that scripts added are not in the markup, so write them out.
      const live = document.querySelectorAll("style");
      const text = (s: CSSStyleSheet | null) => {
        try {
          return [...(s?.cssRules ?? [])].map((r) => r.cssText).join("\n");
        } catch {
          return "";
        }
      };
      copy.querySelectorAll("style").forEach((e, i) => {
        if (!e.textContent?.trim()) e.textContent = text(live[i]?.sheet ?? null);
      });
      for (const s of document.adoptedStyleSheets ?? []) {
        const e = document.createElement("style");
        e.textContent = text(s);
        copy.querySelector("head")?.append(e);
      }
      // What was typed into the page is never kept.
      copy.querySelectorAll("script,noscript,iframe,input[type=hidden],input[type=password]").forEach((e) => e.remove());
      copy.querySelectorAll("input").forEach((e) => e.removeAttribute("value"));
      copy.querySelectorAll("textarea").forEach((e) => (e.textContent = ""));
    } else copy.querySelectorAll("script,style,noscript,svg,iframe,input,textarea,select").forEach((e) => e.remove());
    if (!copy.querySelector("base")) {
      const base = document.createElement("base");
      base.href = document.baseURI;
      copy.querySelector("head")?.prepend(base);
    }
    if (lines.length) {
      const box = document.createElement("div");
      box.id = "leaflet-transcript";
      box.append(Object.assign(document.createElement("h2"), { textContent: "Transcript" }));
      for (let i = 0; i < lines.length; i += 6) box.append(Object.assign(document.createElement("p"), { textContent: lines.slice(i, i + 6).join(" ") }));
      copy.querySelector("body")?.append(box);
    }
    html = (exact && document.doctype ? "<!doctype html>" : "") + copy.outerHTML;
    if (html.length > 8_000_000) html = "";
  }
  return {
    title: meta("og:title", "twitter:title") || document.title,
    excerpt: meta("og:description", "description", "twitter:description").slice(0, 500),
    cover: abs(meta("og:image", "twitter:image")),
    icon: abs(document.querySelector<HTMLLinkElement>('link[rel~="icon"]')?.getAttribute("href") ?? ""),
    selection: getSelection()?.toString() ?? "",
    html,
    transcript: lines.length > 0,
  };
}

async function details(tabId: number | undefined, withHtml: boolean, exact = false): Promise<Partial<PageDetails>> {
  if (tabId === undefined) return {};
  try {
    const [r] = await chrome.scripting.executeScript({ target: { tabId }, func: readPage, args: [withHtml, exact] });
    return r?.result ?? {};
  } catch {
    return {}; // pages the browser protects
  }
}

async function drawHighlights(tabId: number, saved: Saved | null): Promise<void> {
  try {
    await chrome.scripting.executeScript({ target: { tabId }, files: ["page.js"] });
    await chrome.scripting.executeScript({
      target: { tabId },
      func: (list: unknown) => (globalThis as any).__leafletDraw(list),
      args: [(saved?.highlights ?? []).map(({ text, color, note }) => ({ text, color, note: note ?? "" }))],
    });
  } catch {
    /* pages the browser protects */
  }
}

async function badge(tabId: number | undefined, text: string, color = "#3c9c1f", clear = false): Promise<void> {
  if (tabId === undefined) return;
  try {
    await chrome.action.setBadgeBackgroundColor({ tabId, color });
    await chrome.action.setBadgeText({ tabId, text });
    if (clear) setTimeout(() => void chrome.action.setBadgeText({ tabId, text: "" }).catch(() => {}), 4000);
  } catch {
    /* the tab was closed */
  }
}

// ---- Saving -----------------------------------------------------------------

async function saveTab(tab: Tab, params: Record<string, unknown> = {}) {
  if (!isWeb(tab.url)) throw new Error("Only web pages can be saved");
  const { info } = await load();
  const { selection: _s, transcript: _t, html, ...d } = await details(tab.id, info?.archive !== false, info?.exact);
  const out = await change("save", { title: tab.title, ...d, ...(html ? { html } : {}), url: tab.url, ...params });
  await badge(tab.id, out.queued ? "…" : "✓");
  return out;
}

async function highlight(tab: Tab, fallback = "") {
  if (!isWeb(tab.url)) throw new Error("Only text on web pages can be highlighted");
  const { info } = await load();
  const { selection, transcript: _t, html, ...d } = await details(tab.id, info?.archive !== false, info?.exact);
  const text = selection?.trim() || fallback;
  if (!text) throw new Error("Select some text first");
  const out = await change("highlight", { title: tab.title, ...d, ...(html ? { html } : {}), url: tab.url, text });
  await drawHighlights(tab.id!, out.result?.bookmark ?? ({ highlights: [{ text, color: "yellow" }] } as unknown as Saved));
  await badge(tab.id, out.queued ? "…" : "✓");
  return out;
}

/** For menus and shortcuts, where there is no window to show a message in. */
async function quietly(tab: Tab | undefined, job: Promise<unknown>): Promise<void> {
  try {
    await job;
  } catch (e) {
    if (e instanceof NotConnected) return void chrome.runtime.openOptionsPage();
    await badge(tab?.id, "!", "#d94242", true);
  }
}

// ---- Menus, shortcuts, address bar --------------------------------------------

chrome.runtime.onInstalled.addListener(({ reason }) => {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({ id: "panel", title: "Open the side panel", contexts: ["action"] });
    chrome.contextMenus.create({ id: "page", title: "Save page to Leaflet", contexts: ["page"] });
    chrome.contextMenus.create({ id: "link", title: "Save link to Leaflet", contexts: ["link"] });
    chrome.contextMenus.create({ id: "selection", title: "Highlight in Leaflet", contexts: ["selection"] });
  });
  if (reason === "install") void chrome.runtime.openOptionsPage();
});

chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (!tab) return;
  if (info.menuItemId === "page") void quietly(tab, saveTab(tab, { quick: true }));
  else if (info.menuItemId === "panel") void openPanel(tab.windowId).catch(() => {});
  else if (info.menuItemId === "selection") void quietly(tab, highlight(tab, info.selectionText));
  else if (info.menuItemId === "link") {
    const save = async () => {
      if (!isWeb(info.linkUrl)) throw new Error("Only web links can be saved");
      const out = await change("save", { quick: true, url: info.linkUrl, title: (info as { linkText?: string }).linkText });
      await badge(tab.id, out.queued ? "…" : "✓", undefined, true);
    };
    void quietly(tab, save());
  }
});

/** Saving at once from the toolbar button: without a popup, clicks arrive here. */
async function applyInstant(): Promise<void> {
  await chrome.action.setPopup({ popup: (await load()).instant ? "" : "popup.html" });
}
void applyInstant();
chrome.action.onClicked.addListener((tab) => void quietly(tab, saveTab(tab, { quick: true })));

chrome.commands.onCommand.addListener((command, tab) => {
  if (command === "panel") {
    if (tab) void openPanel(tab.windowId).catch(() => {});
    return;
  }
  const run = async () => {
    const t = tab ?? (await chrome.tabs.query({ active: true, currentWindow: true }))[0];
    if (t && command === "save-page") await quietly(t, saveTab(t, { quick: true }));
    if (t && command === "highlight") await quietly(t, highlight(t));
  };
  void run();
});

const xml = (s: string) => s.replace(/[<>&"']/g, (c) => `&#${c.charCodeAt(0)};`);

chrome.omnibox.setDefaultSuggestion({ description: "Search your Leaflet bookmarks" });
chrome.omnibox.onInputChanged.addListener((query, suggest) => {
  const run = async () => {
    const { results } = await call<{ results: Saved[] }>("search", { query, limit: 8 });
    const text = (s: string) => (firefox ? s : xml(s)); // Chrome reads descriptions as XML
    suggest(results.map((r) => ({ content: r.url, description: `${text(r.title)} — ${text(r.url)}` })));
  };
  void run().catch(() => suggest([]));
});
chrome.omnibox.onInputEntered.addListener((text, where) => {
  const run = async () => {
    const url = isWeb(text) ? text : (await call<{ results: Saved[] }>("search", { query: text, limit: 1 })).results[0]?.url;
    if (!isWeb(url)) return;
    if (where === "currentTab") await chrome.tabs.update({ url });
    else await chrome.tabs.create({ url, active: where === "newForegroundTab" });
  };
  void run().catch(() => {});
});

// ---- Marks on saved pages (only with the optional site access) ----------------

chrome.tabs.onUpdated.addListener((tabId, change, tab) => {
  if (change.status !== "complete" || !isWeb(tab.url)) return;
  const run = async () => {
    if (!(await load()).onPages) return;
    const { bookmark } = await call<{ bookmark: Saved | null }>("lookup", { url: tab.url });
    await badge(tabId, bookmark ? "✓" : "");
    if (bookmark?.highlights.length) await drawHighlights(tabId, bookmark);
  };
  void run().catch(() => {});
});

chrome.alarms.onAlarm.addListener((a) => {
  if (a.name === "flush") void flushQueue();
});
chrome.runtime.onStartup.addListener(() => void flushQueue());

// ---- Requests from the popup and the settings page ------------------------------

const requests: Record<string, (m: any) => Promise<unknown>> = {
  /** Everything the popup needs, with what we last knew when Leaflet is closed. */
  async open({ tab }: { tab: Tab }) {
    const { token, info, queue = [] } = await load();
    if (!token) return { connected: false };
    const page = await details(tab.id, false);
    const base = { connected: true, page, waiting: queue.length };
    try {
      await flushQueue();
      const url = tab.url;
      const [fresh, look, hints] = await Promise.all([call<Info>("info"), call("lookup", { url }), call("suggest", { url, title: tab.title })]);
      await store({ info: fresh });
      return { ...base, waiting: 0, online: true, info: fresh, bookmark: look.bookmark, suggest: hints };
    } catch (e) {
      if (e instanceof NotConnected) return { connected: false };
      if (!(e instanceof Offline)) throw e;
      return { ...base, online: false, info: info ?? { collections: [], tags: [], archive: true }, bookmark: null, suggest: { tags: [], folderId: null } };
    }
  },
  save: ({ tab, params }) => saveTab(tab, params),
  highlight: ({ tab }) => highlight(tab),
  async editHighlight({ tab, method, params }) {
    const out = await change(method, params);
    if (out.result) await drawHighlights(tab.id, out.result.bookmark);
    return out;
  },
  async remove({ tab, id }) {
    const out = await change("remove", { id });
    await badge(tab.id, "");
    await drawHighlights(tab.id, null);
    return out;
  },
  async saveTabs({ collection }) {
    const tabs = (await chrome.tabs.query({ currentWindow: true })).filter((t) => isWeb(t.url));
    return change("saveMany", { collection, items: tabs.map((t) => ({ url: t.url, title: t.title })) });
  },
  /** Bookmarks for the side panel: the newest ones, or what matches. */
  async find({ query }) {
    const { results } = await call<{ results: Saved[] }>(query ? "search" : "list", { ...(query ? { query } : {}), limit: 60 });
    return results;
  },
  async setInstant({ on }) {
    await store({ instant: on });
    await applyInstant();
  },
  async status() {
    const { token, onPages, instant, queue = [] } = await load();
    let state = token ? "connected" : "unpaired";
    if (token) {
      await call("info").catch((e) => {
        state = e instanceof NotConnected ? "unpaired" : "offline";
      });
    }
    if (state === "connected") await flushQueue();
    return { state, onPages: !!onPages, instant: !!instant, waiting: queue.length };
  },
  async pair({ name, code }) {
    await pair(name, code);
    await flushQueue();
  },
  async importBookmarks({ name }) {
    return call("importBookmarks", { name, tree: (await chrome.bookmarks.getTree())[0]?.children ?? [] });
  },
};

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (sender.id !== chrome.runtime.id || !Object.hasOwn(requests, message?.type)) return;
  requests[message.type](message).then(
    (value) => reply({ value }),
    (e) => reply({ error: e instanceof Error ? e.message : String(e) }),
  );
  return true; // the answer comes later
});
