import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createUpdater, FIRST_CHECK_MS, IDLE_BEFORE_INSTALL_MS, IDLE_POLL_MS, progressFraction, RECHECK_MS, type UpdateHandle, type UpdateMode } from "../src/updater";

function setup(mode: UpdateMode, opts: { found?: boolean; password?: boolean; failDownload?: boolean; metered?: boolean } = {}) {
  const env = { mode, idle: 0, calls: [] as string[], messages: [] as string[], saveFails: false };
  const handle: UpdateHandle = {
    version: "9.9.9",
    body: "notes",
    download: vi.fn(async (cb) => {
      env.calls.push("download");
      if (opts.failDownload) throw new Error("bad signature");
      cb?.({ event: "Started", data: { contentLength: 100 } });
      cb?.({ event: "Progress", data: { chunkLength: 100 } });
      cb?.({ event: "Finished" });
    }),
    install: vi.fn(async () => void env.calls.push("install")),
    close: vi.fn(async () => {}),
  };
  const check = vi.fn(async () => (opts.found === false ? null : handle));
  const updater = createUpdater({
    mode: () => env.mode,
    check,
    relaunch: async () => void env.calls.push("relaunch"),
    beforeInstall: async () => {
      if (env.saveFails) throw new Error("save failed");
      env.calls.push("save");
    },
    needsPassword: async () => !!opts.password,
    downloadsAlone: async () => !opts.metered,
    idleFor: () => env.idle,
    onChange: () => {},
    message: (t) => void env.messages.push(t),
  });
  return { env, updater, check };
}

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

describe("update modes", () => {
  it("off and manual never contact the server on their own", async () => {
    for (const mode of ["off", "manual"] as const) {
      const { updater, check } = setup(mode);
      updater.start();
      await vi.advanceTimersByTimeAsync(RECHECK_MS * 3);
      expect(check).not.toHaveBeenCalled();
    }
  });

  it("off refuses even a requested check", async () => {
    const { updater, check } = setup("off");
    await updater.check(true);
    expect(check).not.toHaveBeenCalled();
  });

  it("manual finds an update but waits for the user to install it", async () => {
    const { env, updater } = setup("manual");
    await updater.check(true);
    expect(updater.state).toMatchObject({ phase: "available", version: "9.9.9" });
    expect(env.calls).toEqual([]);
    await updater.downloadAndInstall();
    expect(env.calls).toEqual(["download", "save", "install", "relaunch"]);
  });

  it("reports being up to date", async () => {
    const { env, updater } = setup("manual", { found: false });
    await updater.check(true);
    expect(env.messages).toEqual(["Leaflet is up to date."]);
    expect(updater.state.phase).toBe("idle");
  });

  it("auto downloads in the background and installs only once idle", async () => {
    const { env, updater } = setup("auto");
    updater.start();
    await vi.advanceTimersByTimeAsync(FIRST_CHECK_MS + IDLE_POLL_MS * 2);
    expect(updater.state.phase).toBe("ready");
    expect(env.calls).toEqual(["download"]);
    env.idle = IDLE_BEFORE_INSTALL_MS;
    await vi.advanceTimersByTimeAsync(IDLE_POLL_MS);
    expect(env.calls).toEqual(["download", "save", "install", "relaunch"]);
    updater.stop();
  });

  it("auto never opens a password prompt by itself", async () => {
    const { env, updater } = setup("auto", { password: true });
    env.idle = IDLE_BEFORE_INSTALL_MS;
    updater.start();
    await vi.advanceTimersByTimeAsync(FIRST_CHECK_MS + IDLE_POLL_MS * 4);
    expect(env.calls).toEqual(["download"]);
    expect(updater.state.phase).toBe("ready");
    updater.stop();
  });

  it("auto only offers the update on mobile data, and downloads it when asked", async () => {
    const { env, updater } = setup("auto", { metered: true });
    updater.start();
    await vi.advanceTimersByTimeAsync(FIRST_CHECK_MS);
    expect(updater.state.phase).toBe("available");
    expect(env.calls).toEqual([]);
    await updater.downloadAndInstall();
    expect(env.calls).toEqual(["download", "save", "install", "relaunch"]);
    updater.stop();
  });

  it("switching auto off stops background work and a pending install", async () => {
    const { env, updater, check } = setup("auto");
    updater.start();
    await vi.advanceTimersByTimeAsync(FIRST_CHECK_MS);
    env.mode = "off";
    env.idle = IDLE_BEFORE_INSTALL_MS;
    updater.start();
    await vi.advanceTimersByTimeAsync(RECHECK_MS * 2);
    expect(check).toHaveBeenCalledTimes(1);
    expect(env.calls).toEqual(["download"]);
  });
});

describe("update failures", () => {
  it("a failed automatic download is not retried until restart", async () => {
    const { env, updater } = setup("auto", { failDownload: true });
    updater.start();
    await vi.advanceTimersByTimeAsync(FIRST_CHECK_MS + RECHECK_MS * 2);
    expect(env.calls).toEqual(["download"]);
    expect(updater.state.phase).toBe("available");
    updater.stop();
  });

  it("does not install if the library can't be saved first", async () => {
    const { env, updater } = setup("manual");
    env.saveFails = true;
    await updater.check(true);
    await updater.downloadAndInstall();
    expect(env.calls).toEqual(["download"]);
    expect(env.messages[0]).toContain("save failed");
    expect(updater.state.phase).toBe("ready");
  });

  it("computes progress only when the size is known", () => {
    expect(progressFraction({ downloaded: 50, total: 100 })).toBe(0.5);
    expect(progressFraction({ downloaded: 50, total: undefined })).toBeNull();
  });
});
