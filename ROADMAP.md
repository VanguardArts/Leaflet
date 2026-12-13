# Leaflet roadmap

Leaflet 0.4 covers the core of a Raindrop-class bookmark manager: collections,
tags, notes, favorites, smart views, search operators, previews, duplicate and
broken-link tools, trash, backups, and wide import/export support. The items
below are what's left before it's a true flagship, roughly in priority order.

## Next (0.5)
- **Browser extension** (Firefox + Chromium, WebExtensions) to save the current
  tab or a selection in one click, talking to the desktop app over a localhost
  port protected by a token, or via native messaging.
- **Virtualized list rendering** so libraries with 50k+ bookmarks scroll
  smoothly. Today the list renders in pages of 150.
- **Saved searches** that show up in the sidebar.
- **Hierarchical tags** (`dev/rust`) with a tree view. The search already treats
  `#dev` as matching `dev/rust`.
- **Resizable sidebar and details panel**, plus a compact density setting.
- **Inline rename** in the sidebar tree, and keyboard navigation of the tree.
- **Highlights**: save quoted passages with a bookmark (via the extension).

## Later
- **Permanent copies**: archive a readable snapshot (Readability-style) of each
  page, stored locally, with **full-text search** over page content.
- **Reader view** inside the app.
- **Sync** across devices through a user-chosen folder (Syncthing, Nextcloud,
  Dropbox…) using CRDT-merged JSON, or an optional self-hostable sync server.
- **Sharing**: publish a collection as a static HTML page or RSS feed.
- **Mobile companion** (Tauri mobile) built on the same codebase.
- **Smart suggestions**: local, privacy-preserving tag and collection
  suggestions based on domain and title.
- **Reminders**: "read later" dates on bookmarks.
- **Direct browser import** that reads Firefox `places.sqlite` and Chrome
  `Bookmarks` JSON without an export step.
- **Code signing** for Windows and macOS builds.
