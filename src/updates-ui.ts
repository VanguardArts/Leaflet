// Leaflet — connects the updater to Tauri and to the UI (toolbar button,
// update dialog, Settings section).

import { Channel } from "@tauri-apps/api/core";
import { getBundleType, getVersion } from "@tauri-apps/api/app";
import { relaunch } from "@tauri-apps/plugin-process";
import { check } from "@tauri-apps/plugin-updater";
import { openLink } from "./actions";
import { isAndroid, isTauri, native } from "./backend";
import { notify, persistNow, saveSettings, state } from "./store";
import { h, openModal, toast } from "./ui";
import { createUpdater, progressFraction, UPDATE_MODES, type DownloadEvent, type UpdateHandle, type UpdateMode } from "./updater";
import { tr } from "./i18n";

const LATEST = "https://github.com/VanguardArts/Leaflet/releases/latest";

/** The newest release, when it is newer than this app. Android checks who signed it. */
async function checkAndroid(): Promise<UpdateHandle | null> {
  const { finalUrl } = await native<{ finalUrl: string }>("fetch_page", { url: LATEST });
  const version = /\/tag\/v(\d+\.\d+\.\d+)$/.exec(finalUrl)?.[1];
  if (!version) throw new Error(tr("GitHub gave an unexpected answer"));
  if (version.localeCompare(await getVersion(), undefined, { numeric: true }) <= 0) return null;
  return {
    version,
    download: async (onEvent) => {
      const progress = new Channel<DownloadEvent>();
      progress.onmessage = (e) => onEvent?.(e);
      await native("download_update", { version, progress });
    },
    install: () => native("install_update"),
    close: async () => {},
  };
}

let lastInput = Date.now();
const listeners = new Set<() => void>();

export const updater = createUpdater({
  mode: () => state.settings.updateMode,
  check: () => (isAndroid() ? checkAndroid() : check()),
  // Android closes the app itself while it replaces it.
  relaunch: () => (isAndroid() ? Promise.resolve() : relaunch()),
  downloadsAlone: () => !isAndroid(),
  beforeInstall: async () => {
    await persistNow();
    if (state.saveError) throw new Error(tr("your library couldn't be saved first"));
  },
  needsPassword: async () => {
    if (isAndroid()) return true; // it asks before it installs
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
  if (!isTauri()) return;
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
      return tr("Checking…");
    case "available":
      return tr("Version {0} is available.", s.version);
    case "downloading":
      return f === null ? tr("Downloading… {0} MB", (s.downloaded / 1048576).toFixed(1)) : tr("Downloading… {0}%", Math.round(f * 100));
    case "ready":
      return tr("Version {0} is ready to install.", s.version);
    case "installing":
      return tr("Installing…");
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
      textContent: isAndroid()
        ? tr("Downloaded from Leaflet's GitHub releases. Android checks that it has the same signature and asks you before installing. Leaflet closes while it is replaced; your bookmarks and settings are kept.")
        : tr("Downloaded from Leaflet's GitHub releases and verified with its signing key. Your bookmarks and settings are kept. On Linux you may be asked for your password."),
    }),
  );
  const go = h("button.btn.primary", { type: "button", textContent: isAndroid() ? tr("Download and install") : tr("Install and restart"), onclick: () => void updater.downloadAndInstall() });
  m.footer.append(h("button.btn.secondary", { type: "button", textContent: tr("What's new"), onclick: () => void openLink(LATEST) }), h("button.btn.secondary", { type: "button", textContent: tr("Later"), onclick: () => m.close() }), go);
  unwatch = watch(() => {
    const s = updater.state;
    status.textContent = statusText();
    bar.hidden = s.phase !== "downloading";
    fill.style.width = `${Math.round((progressFraction(s) ?? 0) * 100)}%`;
    go.disabled = s.phase !== "available" && s.phase !== "ready";
  });
}

/** Check on request, then offer whatever was found. */
export async function checkForUpdates(): Promise<void> {
  if (!isTauri()) return toast(tr("Updates are available in the Leaflet app."));
  if (state.settings.updateMode === "off") return toast(tr("Updates are turned off in Settings."));
  await updater.check(true);
  if (updater.state.version) updateDialog();
}

/** The "Updates" block of the Settings dialog, and its cleanup function. */
export function updateSettings(): { nodes: HTMLElement[]; dispose: () => void } {
  const s = state.settings;
  const select = h("select", {}, ...UPDATE_MODES.map((m) => h("option", { value: m.id, textContent: m.label })));
  select.value = s.updateMode;
  const description = h("p.muted");
  const status = h("span.muted", { "aria-live": "polite" });
  const button = h("button.btn.secondary", { type: "button", textContent: tr("Check for updates"), onclick: () => void checkForUpdates() });
  let version = "";
  const draw = () => {
    description.textContent = isAndroid() && s.updateMode === "auto" ? tr("Looks for a new version on GitHub while Leaflet is open, and shows a button when there is one.") : UPDATE_MODES.find((m) => m.id === s.updateMode)!.description;
    button.disabled = s.updateMode === "off" || !["idle", "available", "ready"].includes(updater.state.phase);
    status.textContent = statusText() || (version ? tr("You have version {0}.", version) : "");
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
      h("h3.settings-h", { textContent: tr("Updates") }),
      h("label.field.inline", {}, h("span.field-label", { textContent: tr("Update Leaflet") }), select),
      description,
      h("div.row-inline", {}, button, status),
    ],
    dispose,
  };
}
