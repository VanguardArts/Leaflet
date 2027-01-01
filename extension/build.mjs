// Builds the browser extension for Chromium browsers and for Firefox.
// Output: extension/dist/{chrome,firefox}/ and one zip of each.
import { build } from "esbuild";
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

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
  permissions: ["activeTab", "alarms", "contextMenus", "scripting", "storage"],
  host_permissions: ["http://127.0.0.1/*"],
  optional_permissions: ["bookmarks", "tabs"],
  optional_host_permissions: ["https://*/*", "http://*/*"],
  content_security_policy: { extension_pages: "default-src 'self'; connect-src http://127.0.0.1:*; object-src 'none'" },
  omnibox: { keyword: "leaf" },
  commands: {
    _execute_action: { suggested_key: { default: "Alt+Shift+L" } },
    "save-page": { suggested_key: { default: "Alt+Shift+S" }, description: "Save this page" },
    highlight: { suggested_key: { default: "Alt+Shift+H" }, description: "Highlight the selected text" },
  },
  ...(target === "firefox"
    ? { browser_specific_settings: { gecko: { id: "leaflet@vanguardarts.vip", strict_min_version: "140.0", update_url: UPDATES, data_collection_permissions: DATA } } }
    : { minimum_chrome_version: "116" }),
});

rmSync(resolve(ext, "dist"), { recursive: true, force: true });
for (const target of ["chrome", "firefox"]) {
  const out = resolve(ext, "dist", target);
  mkdirSync(out, { recursive: true });
  cpSync(resolve(ext, "static"), out, { recursive: true });
  cpSync(resolve(root, "LICENSE"), resolve(out, "LICENSE"));
  writeFileSync(resolve(out, "manifest.json"), JSON.stringify(manifest(target), null, 2) + "\n");
  await build({
    entryPoints: ["background", "page", "popup", "options"].map((n) => resolve(ext, "src", `${n}.ts`)),
    outdir: out,
    bundle: true,
    format: "iife",
    target: ["chrome116", "firefox140"],
  });
  const zip = resolve(ext, "dist", `Leaflet_${version}_${target}-extension.zip`);
  execFileSync("zip", ["-qrX", zip, "."], { cwd: out });
  console.log(zip);
}
