// Leaflet — Settings sections for the browser extension and for sync.

import { openLink } from "./actions";
import { isTauri, native } from "./backend";
import { applyBridgeSetting, bridgeStatus } from "./bridge";
import { saveSettings, state } from "./store";
import { syncNow, syncStatus, turnSyncOff, turnSyncOn } from "./sync";
import { formatDate, h, relativeTime } from "./ui";

export const EXTENSION_HELP = "https://github.com/VanguardArts/Leaflet/blob/main/extension/README.md";

interface Connection {
  id: string;
  name: string;
  created: number;
}

export function extensionSettings(): HTMLElement[] {
  if (!isTauri()) return [];
  const list = h("div.connections");
  const status = h("p.muted");
  const draw = async () => {
    status.textContent = bridgeStatus.error ?? (bridgeStatus.port ? "Ready. Open the extension in your browser and choose Connect." : "Off. Links you save wait in the browser until you turn this on.");
    const found = bridgeStatus.port ? await native<Connection[]>("bridge_connections") : [];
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

export function syncSettings(): HTMLElement[] {
  if (!isTauri()) return [];
  const box = h("div");
  const draw = () => {
    const folder = state.settings.syncFolder;
    box.replaceChildren(
      h("p.muted", {
        textContent: !folder
          ? "Choose a folder that Syncthing, Nextcloud, Dropbox or a similar service shares between your computers. Leaflet keeps your library in step through it, with no account."
          : syncStatus.error
            ? `Sync problem: ${syncStatus.error}`
            : `On, in ${folder}.${syncStatus.at ? ` Last checked ${relativeTime(syncStatus.at / 1000)}.` : ""}`,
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
  return [h("h3.settings-h", { textContent: "Sync between computers" }), box];
}
