// Leaflet — Settings sections for the browser extension and for sync.

import { copyText, openLink } from "./actions";
import { isAndroid, isTauri, native } from "./backend";
import { applyBridgeSetting, bridgeStatus } from "./bridge";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { backupElsewhere, lastBackup, saveSettings, state } from "./store";
import { syncNow, syncStatus, turnSyncOff, turnSyncOn } from "./sync";
import { formatDate, h, openModal, relativeTime, toast } from "./ui";

export const EXTENSION_HELP = "https://github.com/VanguardArts/Leaflet/blob/main/extension/README.md";

const API_HELP = "https://github.com/VanguardArts/Leaflet/blob/main/docs/api.md";

interface Connection {
  id: string;
  name: string;
  created: number;
  app: boolean;
  readOnly: boolean;
}

export function extensionSettings(): HTMLElement[] {
  if (!isTauri() || isAndroid()) return [];
  const list = h("div.connections");
  const status = h("p.muted");
  const draw = async () => {
    status.textContent = bridgeStatus.error ?? (bridgeStatus.port ? "Ready. Open the extension in your browser and choose Connect." : "Off. Links you save wait in the browser until you turn this on.");
    const found = bridgeStatus.port ? (await native<Connection[]>("bridge_connections")).filter((c) => !c.app) : [];
    list.replaceChildren(
      ...found.map((c) =>
        h(
          "div.connection",
          {},
          h("span", {}, h("strong", { textContent: c.name }), h("small.muted", { textContent: ` connected ${formatDate(c.created)}` })),
          h("button.btn.secondary.small", { type: "button", textContent: "Disconnect", onclick: async () => (await native("bridge_disconnect", { id: c.id }), draw()) }),
        ),
      ),
    );
  };
  const input = h("input", { type: "checkbox", checked: state.settings.extension });
  input.addEventListener("change", async () => {
    state.settings.extension = input.checked;
    saveSettings();
    await applyBridgeSetting();
    await draw();
  });
  void draw();
  return [
    h("h3.settings-h", { textContent: "Browser extension" }),
    h("label.setting", {}, input, h("span", {}, h("strong", { textContent: "Allow the browser extension to connect" }), h("small.muted", { textContent: "Save pages and highlights from Chrome, Edge, Brave or Firefox. Works only on this computer, and only for browsers you approve." }))),
    status,
    list,
    h("div.row-inline", {}, h("button.btn.secondary", { type: "button", textContent: "Get the extension", onclick: () => void openLink(EXTENSION_HELP) })),
  ];
}

/** Access tokens for scripts and AI assistants. */
export function tokenSettings(): HTMLElement[] {
  if (!isTauri() || isAndroid()) return [];
  const list = h("div.connections");
  const draw = async () => {
    const found = (await native<Connection[]>("bridge_connections")).filter((c) => c.app);
    list.replaceChildren(
      ...found.map((c) =>
        h(
          "div.connection",
          {},
          h("span", {}, h("strong", { textContent: c.name }), h("small.muted", { textContent: ` ${c.readOnly ? "read-only" : "can make changes"}, created ${formatDate(c.created)}` })),
          h("button.btn.secondary.small", { type: "button", textContent: "Revoke", onclick: async () => (await native("bridge_disconnect", { id: c.id }), draw()) }),
        ),
      ),
    );
  };
  void draw();
  return [
    h("h3.settings-h", { textContent: "Scripts and AI assistants" }),
    h("p.muted", { textContent: "Create an access token to let a script, or an assistant such as Claude, search and organize your bookmarks. An assistant may send what it reads to its own provider." }),
    list,
    h(
      "div.row-inline",
      {},
      h("button.btn.secondary", {
        type: "button",
        textContent: "Create access token…",
        onclick: () => (bridgeStatus.port ? tokenDialog(draw) : toast("Turn on “Allow the browser extension to connect” first.")),
      }),
      h("button.btn.secondary", { type: "button", textContent: "How to use it", onclick: () => void openLink(API_HELP) }),
    ),
  ];
}

function tokenDialog(done: () => void): void {
  const m = openModal("Create access token");
  const name = h("input", { type: "text", value: "Claude", maxLength: 60 });
  const write = h("input", { type: "checkbox" });
  const create = h("button.btn.primary", { type: "button", textContent: "Create" });
  m.body.append(
    h("label.field", {}, h("span.field-label", { textContent: "Name" }), name),
    h("label.check", {}, write, h("span", { textContent: "Allow it to add, change and trash bookmarks" })),
  );
  m.footer.append(create);
  create.addEventListener("click", async () => {
    let token: string;
    try {
      token = await native<string>("bridge_create_token", { name: name.value, readOnly: !write.checked });
    } catch (e) {
      return toast(String(e));
    }
    const url = `http://127.0.0.1:${bridgeStatus.port}/mcp`;
    const row = (label: string, value: string) =>
      h(
        "div.field",
        {},
        h("span.field-label", { textContent: label }),
        h("div.token-row", {}, h("code", { textContent: value }), h("button.btn.secondary.small", { type: "button", textContent: "Copy", onclick: () => void copyText(value, label) })),
      );
    m.body.replaceChildren(
      h("p.muted", { textContent: "Copy it now: it is not shown again. Anyone who has it can use your library from this computer." }),
      row("Token", token),
      row("Assistant address (MCP)", url),
      row("Command for Claude Code", `claude mcp add --transport http leaflet ${url} --header "Authorization: Bearer ${token}"`),
    );
    create.replaceWith(h("button.btn.primary", { type: "button", textContent: "Done", onclick: () => m.close() }));
    done();
  });
}

export function syncSettings(): HTMLElement[] {
  if (!isTauri()) return [];
  const box = h("div");
  const draw = () => {
    const folder = state.settings.syncFolder;
    box.replaceChildren(
      h("p.muted", {
        textContent: !folder
          ? "Choose a folder that Syncthing, Nextcloud, Dropbox or a similar service shares between your devices. Leaflet keeps your library in step through it, with no account."
          : syncStatus.error
            ? `Sync problem: ${syncStatus.error}`
            : `On, in ${state.settings.syncFolderName || folder}.${syncStatus.at ? ` Last checked ${relativeTime(syncStatus.at / 1000)}.` : ""}`,
      }),
      folder
        ? h(
            "div.row-inline",
            {},
            h("button.btn.secondary", { type: "button", textContent: "Sync now", onclick: async () => (await syncNow(), draw()) }),
            h("button.btn.secondary", { type: "button", textContent: "Turn off", title: "Your library stays on this device", onclick: async () => (await turnSyncOff(), draw()) }),
          )
        : h("div.row-inline", {}, h("button.btn.secondary", { type: "button", textContent: "Choose a folder…", onclick: async () => (await turnSyncOn(), draw()) })),
    );
  };
  draw();
  return [h("h3.settings-h", { textContent: "Sync between devices" }), box];
}

/** A second place for the daily backup, such as another drive. */
export function backupFolderSettings(): HTMLElement[] {
  if (!isTauri() || isAndroid()) return [];
  const box = h("div.backup-elsewhere");
  const use = async (folder: string) => {
    state.settings.backupFolder = folder;
    saveSettings();
    await backupElsewhere(true);
    draw();
  };
  const choose = async () => {
    const folder = await openDialog({ directory: true, title: "Choose a folder for backups" });
    if (typeof folder === "string") await use(folder);
  };
  const draw = () => {
    const folder = state.settings.backupFolder;
    const last = lastBackup();
    box.replaceChildren(
      h("p.muted", {
        textContent: !folder
          ? "You can also keep a copy somewhere else, such as another drive or a folder your cloud storage watches."
          : last.error
            ? `Backup problem in ${folder}: ${last.error}`
            : `Also copied once a day to ${folder} (newest 30 kept). Last copy: ${last.day ?? "none yet"}. Saved pages and files are not included.`,
      }),
      h(
        "div.row-inline",
        {},
        h("button.btn.secondary", { type: "button", textContent: folder ? "Change folder…" : "Choose a folder…", onclick: () => void choose() }),
        folder ? h("button.btn.secondary", { type: "button", textContent: "Copy now", onclick: () => void use(folder) }) : null,
        folder ? h("button.btn.secondary", { type: "button", textContent: "Turn off", title: "Backups already there stay", onclick: () => void use("") }) : null,
      ),
    );
  };
  draw();
  return [box];
}
