// Builds the browser extension for Chromium browsers and for Firefox.
// Output: extension/dist/{chrome,firefox}/ and one zip of each.
// With --store, the Firefox build is the one for addons.mozilla.org, which
// does its own updates and refuses an update address.
import { build } from "esbuild";
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const store = process.argv.includes("--store");
const ext = import.meta.dirname;
const root = resolve(ext, "..");
const { version } = JSON.parse(readFileSync(resolve(root, "package.json"), "utf8"));
const icons = Object.fromEntries([16, 32, 48, 128].map((s) => [s, `icons/${s}.png`]));

// Attached to each release next to the signed .xpi; written by sign.sh.
const UPDATES = "https://github.com/VanguardArts/Leaflet/releases/latest/download/firefox-updates.json";
// Mozilla counts everything that leaves the browser, and Leaflet is another
// program, even though it runs on the same computer.
const DATA = { required: ["browsingActivity", "websiteContent", "searchTerms"], optional: ["bookmarksInfo"] };

const manifest = (target) => ({
  manifest_version: 3,
  name: "Leaflet Bookmarks",
  version,
  description: "Save pages, links and highlights to Leaflet, the free bookmark manager on your own computer.",
  homepage_url: "https://github.com/VanguardArts/Leaflet",
  icons,
  action: { default_popup: "popup.html", default_title: "Save to Leaflet", default_icon: icons },
  options_ui: { page: "options.html", open_in_tab: true },
  background: target === "firefox" ? { scripts: ["background.js"] } : { service_worker: "background.js" },
  permissions: ["activeTab", "alarms", "contextMenus", "scripting", ...(target === "firefox" ? [] : ["sidePanel"]), "storage"],
  host_permissions: ["http://127.0.0.1/*"],
  optional_permissions: ["bookmarks", "tabs"],
  optional_host_permissions: ["https://*/*", "http://*/*"],
  content_security_policy: { extension_pages: "default-src 'self'; connect-src http://127.0.0.1:*; object-src 'none'" },
  omnibox: { keyword: "leaf" },
  commands: {
    _execute_action: { suggested_key: { default: "Alt+Shift+L" } },
    "save-page": { suggested_key: { default: "Alt+Shift+S" }, description: "Save this page" },
    highlight: { suggested_key: { default: "Alt+Shift+H" }, description: "Highlight the selected text" },
    panel: { suggested_key: { default: "Alt+Shift+B" }, description: "Open the side panel" },
  },
  ...(target === "firefox"
    ? { sidebar_action: { default_panel: "panel.html", default_title: "Leaflet", default_icon: icons, open_at_install: false }, browser_specific_settings: { gecko: { id: "leaflet@vanguardarts.vip", strict_min_version: "140.0", ...(store ? {} : { update_url: UPDATES }), data_collection_permissions: DATA } } }
    : { side_panel: { default_path: "panel.html" }, minimum_chrome_version: "116" }),
});

rmSync(resolve(ext, "dist"), { recursive: true, force: true });
for (const target of ["chrome", "firefox"]) {
  const out = resolve(ext, "dist", target);
  mkdirSync(out, { recursive: true });
  cpSync(resolve(ext, "static"), out, { recursive: true });
  // The side panel is the popup with a search page next to the form.
  writeFileSync(resolve(out, "panel.html"), readFileSync(resolve(out, "popup.html"), "utf8").replace('class="popup"', 'class="popup panel"'));
  cpSync(resolve(root, "LICENSE"), resolve(out, "LICENSE"));
  writeFileSync(resolve(out, "manifest.json"), JSON.stringify(manifest(target), null, 2) + "\n");
  await build({
    entryPoints: ["background", "page", "popup", "options"].map((n) => resolve(ext, "src", `${n}.ts`)),
    outdir: out,
    bundle: true,
    format: "iife",
    target: ["chrome116", "firefox140"],
  });
  const zip = resolve(ext, "dist", `Leaflet_${version}_${target}-extension${store ? "-store" : ""}.zip`);
  execFileSync("zip", ["-qrX", zip, "."], { cwd: out });
  console.log(zip);
}
