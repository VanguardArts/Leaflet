// Leaflet — connects the updater to Tauri and to the UI (toolbar button,
// update dialog, Settings section).

import { getBundleType, getVersion } from "@tauri-apps/api/app";
import { relaunch } from "@tauri-apps/plugin-process";
import { check } from "@tauri-apps/plugin-updater";
import { openLink } from "./actions";
import { isAndroid, isTauri, native } from "./backend";
import { notify, persistNow, saveSettings, state } from "./store";
import { h, openModal, toast } from "./ui";
import { createUpdater, progressFraction, UPDATE_MODES, type UpdateMode } from "./updater";

let lastInput = Date.now();
const listeners = new Set<() => void>();

export const updater = createUpdater({
  mode: () => state.settings.updateMode,
  check: () => check(),
  relaunch,
  beforeInstall: async () => {
    await persistNow();
    if (state.saveError) throw new Error("your library couldn't be saved first");
  },
  needsPassword: async () => {
    const type = String(await getBundleType().catch(() => ""));
    return type === "deb" || type === "rpm";
  },
  // Never restart under an open dialog, which may hold unsaved text.
  idleFor: () => (document.querySelector(".modal-backdrop, .tutorial-backdrop") ? 0 : Date.now() - lastInput),
  onChange: () => {
    listeners.forEach((fn) => fn());
    renderUpdateButton();
  },
  message: (text) => toast(text),
});

/** Start background checks if the user has chosen automatic updates. */
export function initUpdates(): void {
  if (!isTauri() || isAndroid()) return;
  for (const type of ["pointerdown", "pointermove", "keydown", "wheel"]) {
    window.addEventListener(type, () => (lastInput = Date.now()), { capture: true, passive: true });
  }
  updater.start();
}

function statusText(): string {
  const s = updater.state;
  const f = progressFraction(s);
  switch (s.phase) {
    case "checking":
      return "Checking…";
    case "available":
      return `Version ${s.version} is available.`;
    case "downloading":
      return f === null ? `Downloading… ${(s.downloaded / 1048576).toFixed(1)} MB` : `Downloading… ${Math.round(f * 100)}%`;
    case "ready":
      return `Version ${s.version} is ready to install.`;
    case "installing":
      return "Installing…";
    default:
      return "";
  }
}

function renderUpdateButton(): void {
  const btn = document.querySelector<HTMLButtonElement>("#btn-update");
  if (!btn) return;
  const { phase, version } = updater.state;
  btn.hidden = !version || phase === "idle" || phase === "checking";
  btn.title = statusText();
}

/** Run `fn` on every updater change until the returned function is called. */
function watch(fn: () => void): () => void {
  listeners.add(fn);
  fn();
  return () => listeners.delete(fn);
}

export function updateDialog(): void {
  let unwatch = () => {};
  const m = openModal(`Leaflet ${updater.state.version ?? ""}`.trim(), { onClose: () => unwatch() });
  const status = h("p", { "aria-live": "polite" });
  const fill = h("div.progress-fill");
  const bar = h("div.progress", {}, fill);
  const notes = updater.state.notes.trim();
  m.body.append(status, bar);
  if (notes) m.body.append(h("pre.update-notes", { textContent: notes }));
  m.body.append(
    h("p.muted", {
      textContent: "Downloaded from Leaflet's GitHub releases and verified with its signing key. Your bookmarks and settings are kept. On Linux you may be asked for your password.",
    }),
  );
  const go = h("button.btn.primary", { type: "button", textContent: "Install and restart", onclick: () => void updater.downloadAndInstall() });
  m.footer.append(h("button.btn.secondary", { type: "button", textContent: "Later", onclick: () => m.close() }), go);
  unwatch = watch(() => {
    const s = updater.state;
    status.textContent = statusText();
    bar.hidden = s.phase !== "downloading";
    fill.style.width = `${Math.round((progressFraction(s) ?? 0) * 100)}%`;
    go.disabled = s.phase !== "available" && s.phase !== "ready";
  });
}

const LATEST = "https://github.com/VanguardArts/Leaflet/releases/latest";

/** Android installs apps itself, so only point to the new version. */
async function checkOnAndroid(): Promise<void> {
  try {
    const { finalUrl } = await native<{ finalUrl: string }>("fetch_page", { url: LATEST });
    const latest = /\/tag\/v([\d.]+)$/.exec(finalUrl)?.[1];
    if (!latest) throw new Error("GitHub gave an unexpected answer");
    if (latest.localeCompare(await getVersion(), undefined, { numeric: true }) <= 0) toast("You have the latest version.");
    else toast(`Version ${latest} is available.`, { label: "Download", run: () => void openLink(LATEST) }, 15_000);
  } catch (e) {
    toast(`Couldn't check for updates: ${e instanceof Error ? e.message : e}`);
  }
}

/** Check on request, then offer whatever was found. */
export async function checkForUpdates(): Promise<void> {
  if (!isTauri()) return toast("Updates are available in the Leaflet app.");
  if (isAndroid()) return checkOnAndroid();
  if (state.settings.updateMode === "off") return toast("Updates are turned off in Settings.");
  await updater.check(true);
  if (updater.state.version) updateDialog();
}

/** The "Updates" block of the Settings dialog, and its cleanup function. */
export function updateSettings(): { nodes: HTMLElement[]; dispose: () => void } {
  if (isAndroid()) {
    const status = h("span.muted");
    void getVersion().then((v) => (status.textContent = `You have version ${v}.`));
    const button = h("button.btn.secondary", { type: "button", textContent: "Check for updates", onclick: () => void checkOnAndroid() });
    return { nodes: [h("h3.settings-h", { textContent: "Updates" }), h("div.row-inline", {}, button, status)], dispose: () => {} };
  }
  const s = state.settings;
  const select = h("select", {}, ...UPDATE_MODES.map((m) => h("option", { value: m.id, textContent: m.label })));
  select.value = s.updateMode;
  const description = h("p.muted");
  const status = h("span.muted", { "aria-live": "polite" });
  const button = h("button.btn.secondary", { type: "button", textContent: "Check for updates", onclick: () => void checkForUpdates() });
  let version = "";
  const draw = () => {
    description.textContent = UPDATE_MODES.find((m) => m.id === s.updateMode)!.description;
    button.disabled = s.updateMode === "off" || !["idle", "available", "ready"].includes(updater.state.phase);
    status.textContent = statusText() || (version ? `You have version ${version}.` : "");
  };
  select.addEventListener("change", () => {
    s.updateMode = select.value as UpdateMode;
    saveSettings();
    updater.start();
    notify();
    draw();
  });
  const dispose = watch(draw);
  if (isTauri()) {
    void getVersion().then((v) => {
      version = v;
      draw();
    });
  }
  return {
    nodes: [
      h("h3.settings-h", { textContent: "Updates" }),
      h("label.field.inline", {}, h("span.field-label", { textContent: "Update Leaflet" }), select),
      description,
      h("div.row-inline", {}, button, status),
    ],
    dispose,
  };
}
