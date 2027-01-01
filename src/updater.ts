// Leaflet — in-app updates from signed GitHub releases.
//
// Three modes (Settings → Updates):
//   auto   — check in the background, download, then install and restart once
//            the app has been idle for a while. Package-manager installs
//            (.deb/.rpm) need a password, so those stop at "ready to install".
//   manual — never contact GitHub unless the user clicks "Check for updates".
//   off    — never check.
//
// The plugin verifies every download against the public key in
// tauri.conf.json before installing. The logic here takes its side effects as
// parameters so it can be tested without Tauri.

import { tr } from "./i18n";
export type UpdateMode = "auto" | "manual" | "off";

export const UPDATE_MODES: { id: UpdateMode; label: string; description: string }[] = [
  { id: "auto", label: tr("Automatic"), description: tr("Checks GitHub in the background, downloads new versions, and restarts to install them when you're not using Leaflet.") },
  { id: "manual", label: tr("Manual"), description: tr("Only checks when you press the button below.") },
  { id: "off", label: tr("Off"), description: tr("Never checks for updates.") },
];

export type UpdatePhase = "idle" | "checking" | "available" | "downloading" | "ready" | "installing";

export interface UpdateState {
  phase: UpdatePhase;
  version: string | null;
  notes: string;
  downloaded: number;
  total: number | undefined;
}

export type DownloadEvent =
  | { event: "Started"; data: { contentLength?: number } }
  | { event: "Progress"; data: { chunkLength: number } }
  | { event: "Finished" };

/** The parts of the plugin's `Update` we use. */
export interface UpdateHandle {
  version: string;
  body?: string;
  download(onEvent?: (e: DownloadEvent) => void): Promise<void>;
  install(): Promise<void>;
  close(): Promise<void>;
}

export interface UpdaterDeps {
  mode: () => UpdateMode;
  check: () => Promise<UpdateHandle | null>;
  relaunch: () => Promise<void>;
  /** Flush unsaved changes; on Windows the installer ends the app. */
  beforeInstall: () => Promise<void>;
  /** True when installing would show a password prompt (.deb/.rpm). */
  needsPassword: () => Promise<boolean>;
  /** False when a background check should only tell the user (mobile data). */
  downloadsAlone?: () => Promise<boolean>;
  /** Milliseconds since the last input, or 0 while the app is busy. */
  idleFor: () => number;
  onChange: () => void;
  message: (text: string) => void;
}

export const FIRST_CHECK_MS = 5_000;
export const RECHECK_MS = 6 * 60 * 60 * 1000;
export const IDLE_POLL_MS = 15_000;
/** How long the app must be untouched before an automatic restart. */
export const IDLE_BEFORE_INSTALL_MS = 2 * 60 * 1000;

const IDLE: UpdateState = { phase: "idle", version: null, notes: "", downloaded: 0, total: undefined };

/** Download progress as 0–1, or null when the size is unknown. */
export function progressFraction(s: Pick<UpdateState, "downloaded" | "total">): number | null {
  return s.total && s.total > 0 ? Math.min(1, s.downloaded / s.total) : null;
}

export function createUpdater(deps: UpdaterDeps) {
  let state: UpdateState = IDLE;
  let handle: UpdateHandle | null = null;
  /** Version whose automatic update failed; not retried until restart. */
  let failedVersion: string | null = null;
  let timers: ReturnType<typeof setTimeout>[] = [];

  const set = (patch: Partial<UpdateState>) => {
    state = { ...state, ...patch };
    deps.onChange();
  };
  const reason = (e: unknown) => (e instanceof Error ? e.message : String(e));

  async function download(): Promise<boolean> {
    if (!handle || state.phase !== "available") return false;
    const update = handle;
    set({ phase: "downloading", downloaded: 0, total: undefined });
    try {
      await update.download((e) => {
        if (e.event === "Started") set({ total: e.data.contentLength });
        else if (e.event === "Progress") set({ downloaded: state.downloaded + e.data.chunkLength });
      });
      set({ phase: "ready" });
      return true;
    } catch (e) {
      failedVersion = update.version;
      set({ phase: "available" });
      deps.message(tr("Couldn't download the update: {0}", reason(e)));
      return false;
    }
  }

  async function install(): Promise<void> {
    if (!handle || state.phase !== "ready") return;
    const update = handle;
    set({ phase: "installing" });
    try {
      await deps.beforeInstall();
      await update.install();
      await deps.relaunch();
    } catch (e) {
      failedVersion = update.version;
      set({ phase: "ready" });
      deps.message(tr("Couldn't install the update: {0}", reason(e)));
    }
  }

  /** Check GitHub. Background failures stay quiet: being offline is normal. */
  async function check(byUser: boolean): Promise<void> {
    const mode = deps.mode();
    if (mode === "off" || (!byUser && mode !== "auto")) return;
    if (state.phase !== "idle" && state.phase !== "available") return;
    const before = state;
    set({ phase: "checking" });
    try {
      const found = await deps.check();
      if (found) {
        if (handle && handle !== found) void handle.close().catch(() => undefined);
        handle = found;
        set({ ...IDLE, phase: "available", version: found.version, notes: found.body ?? "" });
      } else {
        handle = null;
        set(IDLE);
        if (byUser) deps.message(tr("Leaflet is up to date."));
      }
    } catch (e) {
      set(before);
      if (byUser) deps.message(tr("Couldn't check for updates: {0}", reason(e)));
      else console.warn("background update check failed:", e);
    }
    // The mode may have changed while the check was running.
    if (!byUser && deps.mode() === "auto" && handle && handle.version !== failedVersion && (await (deps.downloadsAlone?.() ?? true))) await download();
  }

  async function installIfIdle(): Promise<void> {
    if (deps.mode() !== "auto" || state.phase !== "ready" || handle?.version === failedVersion) return;
    if (deps.idleFor() < IDLE_BEFORE_INSTALL_MS || (await deps.needsPassword())) return;
    // Re-check: the user may have come back while we were asking.
    if (deps.mode() === "auto" && deps.idleFor() >= IDLE_BEFORE_INSTALL_MS) await install();
  }

  function stop(): void {
    timers.forEach(clearTimeout);
    timers = [];
  }

  /** (Re)start background work for the current mode. Call after changing it. */
  function start(): void {
    stop();
    if (deps.mode() !== "auto") return;
    timers = [
      setTimeout(() => void check(false), FIRST_CHECK_MS),
      setInterval(() => void check(false), RECHECK_MS),
      setInterval(() => void installIfIdle(), IDLE_POLL_MS),
    ];
  }

  return {
    get state() {
      return state;
    },
    check,
    /** "Install and restart": download first if that hasn't happened yet. */
    async downloadAndInstall(): Promise<void> {
      if (state.phase === "ready" || (await download())) await install();
    },
    start,
    stop,
  };
}

export type Updater = ReturnType<typeof createUpdater>;
