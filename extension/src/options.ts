import { $, ask, browserName, firefox, SITES } from "./common";

async function refresh(): Promise<void> {
  const s = await ask<{ state: string; onPages: boolean; instant: boolean; waiting: number }>("status");
  $("state").textContent = {
    connected: "Connected to Leaflet",
    offline: "Connected, but Leaflet is closed or its browser connection is off",
    unpaired: "Not connected yet",
  }[s.state]!;
  $("state").className = `state ${s.state}`;
  $("waiting").textContent = s.waiting && s.state !== "connected" ? `${s.waiting} saved here, waiting for Leaflet.` : "";
  $("pair-box").hidden = s.state !== "unpaired";
  $("features").hidden = s.state === "unpaired";
  $<HTMLInputElement>("instant").checked = s.instant;
  $<HTMLInputElement>("on-pages").checked = s.onPages && (await chrome.permissions.contains(SITES));
}

const show = (id: string, text: string, error = false) => {
  $(id).textContent = text;
  $(id).className = error ? "error" : "muted";
};

$("pair").onclick = async () => {
  const button = $<HTMLButtonElement>("pair");
  const code = String(100_000 + (crypto.getRandomValues(new Uint32Array(1))[0] % 900_000));
  $("code").textContent = code;
  $("code-box").hidden = false;
  button.disabled = true;
  show("pair-message", "");
  try {
    await ask("pair", { name: browserName(), code });
  } catch (e) {
    const text = (e as Error).message;
    show("pair-message", /not running/.test(text) ? "Leaflet isn't answering. Open it, and check that Settings → Browser extension is on." : text, true);
  }
  button.disabled = false;
  $("code-box").hidden = true;
  await refresh();
};

$("instant").onchange = () => void ask("setInstant", { on: $<HTMLInputElement>("instant").checked });

$("on-pages").onchange = async () => {
  const box = $<HTMLInputElement>("on-pages");
  const on = box.checked && (await chrome.permissions.request(SITES));
  if (!on) await chrome.permissions.remove(SITES).catch(() => false);
  await chrome.storage.local.set({ onPages: on });
  box.checked = on;
};

$("import").onclick = async () => {
  // Firefox also asks about the data itself; Chromium does not know that field.
  const wanted = { permissions: ["bookmarks"], ...(firefox ? { data_collection: ["bookmarksInfo"] } : {}) };
  if (!(await chrome.permissions.request(wanted as chrome.permissions.Permissions))) return;
  show("import-message", "Importing…");
  try {
    const { imported } = await ask("importBookmarks", { name: browserName().split(" ")[0] });
    show("import-message", `Imported ${imported.toLocaleString()} bookmarks into a new collection.`);
  } catch (e) {
    show("import-message", (e as Error).message, true);
  }
};

void refresh();
