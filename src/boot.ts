// Leaflet — starts the app once its language is known, because many texts are
// read while the modules load.

import { loadLanguage } from "./i18n";

let wanted = "";
try {
  wanted = JSON.parse(localStorage.getItem("leaflet.settings") ?? "{}").language ?? "";
} catch {
  // Unreadable settings: follow the system.
}

void loadLanguage(wanted)
  .catch((e) => console.warn("Could not load the language", e))
  .then(() => import("./main"));
