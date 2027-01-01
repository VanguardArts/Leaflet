// Leaflet — Settings sections for the browser extension and for sync.

import { copyText, openLink } from "./actions";
import { isAndroid, isTauri, native } from "./backend";
import { applyBridgeSetting, bridgeStatus } from "./bridge";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { backupElsewhere, lastBackup, saveSettings, state } from "./store";
import { syncNow, syncStatus, turnSyncOff, turnSyncOn } from "./sync";
import { formatDate, h, openModal, relativeTime, toast } from "./ui";
import { tr } from "./i18n";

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
    status.textContent = bridgeStatus.error ?? (bridgeStatus.port ? tr("Ready. Open the extension in your browser and choose Connect.") : tr("Off. Links you save wait in the browser until you turn this on."));
    const found = bridgeStatus.port ? (await native<Connection[]>("bridge_connections")).filter((c) => !c.app) : [];
    list.replaceChildren(
      ...found.map((c) =>
        h(
          "div.connection",
          {},
          h("span", {}, h("strong", { textContent: c.name }), h("small.muted", { textContent: " " + tr("connected {0}", formatDate(c.created)) })),
          h("button.btn.secondary.small", { type: "button", textContent: tr("Disconnect"), onclick: async () => (await native("bridge_disconnect", { id: c.id }), draw()) }),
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
    h("h3.settings-h", { textContent: tr("Browser extension") }),
    h("label.setting", {}, input, h("span", {}, h("strong", { textContent: tr("Allow the browser extension to connect") }), h("small.muted", { textContent: tr("Save pages and highlights from Chrome, Edge, Brave or Firefox. Works only on this computer, and only for browsers you approve.") }))),
    status,
    list,
    h("div.row-inline", {}, h("button.btn.secondary", { type: "button", textContent: tr("Get the extension"), onclick: () => void openLink(EXTENSION_HELP) })),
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
          h("span", {}, h("strong", { textContent: c.name }), h("small.muted", { textContent: " " + tr("{0}, created {1}", c.readOnly ? "read-only" : tr("can make changes"), formatDate(c.created)) })),
          h("button.btn.secondary.small", { type: "button", textContent: tr("Revoke"), onclick: async () => (await native("bridge_disconnect", { id: c.id }), draw()) }),
        ),
      ),
    );
  };
  void draw();
  return [
    h("h3.settings-h", { textContent: tr("Scripts and AI assistants") }),
    h("p.muted", { textContent: tr("Create an access token to let a script, or an assistant such as Claude, search and organize your bookmarks. An assistant may send what it reads to its own provider.") }),
    list,
    h(
      "div.row-inline",
      {},
      h("button.btn.secondary", {
        type: "button",
        textContent: tr("Create access token…"),
        onclick: () => (bridgeStatus.port ? tokenDialog(draw) : toast(tr("Turn on “Allow the browser extension to connect” first."))),
      }),
      h("button.btn.secondary", { type: "button", textContent: tr("How to use it"), onclick: () => void openLink(API_HELP) }),
    ),
  ];
}

function tokenDialog(done: () => void): void {
  const m = openModal(tr("Create access token"));
  const name = h("input", { type: "text", value: "Claude", maxLength: 60 });
  const write = h("input", { type: "checkbox" });
  const create = h("button.btn.primary", { type: "button", textContent: tr("Create") });
  m.body.append(
    h("label.field", {}, h("span.field-label", { textContent: tr("Name") }), name),
    h("label.check", {}, write, h("span", { textContent: tr("Allow it to add, change and trash bookmarks") })),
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
        h("div.token-row", {}, h("code", { textContent: value }), h("button.btn.secondary.small", { type: "button", textContent: tr("Copy"), onclick: () => void copyText(value, label) })),
      );
    m.body.replaceChildren(
      h("p.muted", { textContent: tr("Copy it now: it is not shown again. Anyone who has it can use your library from this computer.") }),
      row(tr("Token"), token),
      row(tr("Assistant address (MCP)"), url),
      row(tr("Command for Claude Code"), `claude mcp add --transport http leaflet ${url} --header "Authorization: Bearer ${token}"`),
    );
    create.replaceWith(h("button.btn.primary", { type: "button", textContent: tr("Done"), onclick: () => m.close() }));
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
          ? tr("Choose a folder that Syncthing, Nextcloud, Dropbox or a similar service shares between your devices. Leaflet keeps your library in step through it, with no account.")
          : syncStatus.error
            ? tr("Sync problem: {0}", syncStatus.error)
            : tr("On, in {0}.{1}", state.settings.syncFolderName || folder, syncStatus.at ? " " + tr("Last checked {0}.", relativeTime(syncStatus.at / 1000)) : ""),
      }),
      folder
        ? h(
            "div.row-inline",
            {},
            h("button.btn.secondary", { type: "button", textContent: tr("Sync now"), onclick: async () => (await syncNow(), draw()) }),
            h("button.btn.secondary", { type: "button", textContent: tr("Turn off"), title: tr("Your library stays on this device"), onclick: async () => (await turnSyncOff(), draw()) }),
          )
        : h("div.row-inline", {}, h("button.btn.secondary", { type: "button", textContent: tr("Choose a folder…"), onclick: async () => (await turnSyncOn(), draw()) })),
    );
  };
  draw();
  return [h("h3.settings-h", { textContent: tr("Sync between devices") }), box];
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
    const folder = await openDialog({ directory: true, title: tr("Choose a folder for backups") });
    if (typeof folder === "string") await use(folder);
  };
  const draw = () => {
    const folder = state.settings.backupFolder;
    const last = lastBackup();
    box.replaceChildren(
      h("p.muted", {
        textContent: !folder
          ? tr("You can also keep a copy somewhere else, such as another drive or a folder your cloud storage watches.")
          : last.error
            ? tr("Backup problem in {0}: {1}", folder, last.error)
            : tr("Also copied once a day to {0} (newest 30 kept). Last copy: {1}. Saved pages and files are not included.", folder, last.day ?? tr("none yet")),
      }),
      h(
        "div.row-inline",
        {},
        h("button.btn.secondary", { type: "button", textContent: folder ? tr("Change folder…") : tr("Choose a folder…"), onclick: () => void choose() }),
        folder ? h("button.btn.secondary", { type: "button", textContent: tr("Copy now"), onclick: () => void use(folder) }) : null,
        folder ? h("button.btn.secondary", { type: "button", textContent: tr("Turn off"), title: tr("Backups already there stay"), onclick: () => void use("") }) : null,
      ),
    );
  };
  draw();
  return [box];
}
