<p align="center">
  <img src="src-tauri/icons/icon.png" width="128" alt="Leaflet logo" />
</p>

<h1 align="center">Leaflet</h1>
<p align="center"><em>Your little corner of the internet.</em></p>

<p align="center">
  <strong>A free and open-source bookmark manager — native, fast, and yours.</strong>
</p>

<p align="center">
  <a href="https://github.com/VanguardArts/Leaflet/blob/main/LICENSE"><img src="https://img.shields.io/badge/license-GPL--3.0--or--later-blue.svg" alt="License: GPL-3.0-or-later"></a>
  <a href="#-support"><img src="https://img.shields.io/badge/sponsor-❤-ea4aaa.svg" alt="Sponsor"></a>
</p>

---

**Leaflet** is a bookmark manager in the spirit of Raindrop — but native,
private, and fully open source. Your bookmarks live in a single human-readable
library that is saved locally, backed up daily, and round-trips to the
[Netscape bookmarks file](#-file-format--storage) format that every browser speaks.

The name is deliberate: a *leaflet* is both a small leaf and a small printed
publication — and it lends itself to a tree. Everything you save is a little
leaf on your own tree of the internet.

> Built by **[Vanguard Arts SRL](https://vanguardarts.vip/)**.

---

## 📦 Install

Prebuilt installers for **Windows, macOS, Linux, and Android** are published on the
[**Releases**](https://github.com/VanguardArts/Leaflet/releases) page.

### 🪟 Windows
Download the **`.msi`** installer (or **`-setup.exe`**), then run it. Windows
SmartScreen may warn because Leaflet is unsigned — click **More info → Run
anyway**.

### 🍎 macOS
Download the **`.dmg`** for your chip — **Apple Silicon** (M1/M2/M3/M4) or
**Intel** — open it and drag Leaflet into Applications. Gatekeeper may warn
because Leaflet is unsigned — right-click → **Open** (or allow it under System
Settings → Privacy & Security).

### 🐧 Linux
- **AppImage** — works on any modern distro. Download, make it executable, run:

  ```bash
  chmod +x Leaflet_*_amd64.AppImage
  ./Leaflet_*_amd64.AppImage
  ```

- **Debian / Ubuntu / Mint** (`.deb`):

  ```bash
  sudo apt install ./Leaflet_*_amd64.deb
  ```

- **Fedora / RHEL / openSUSE** (`.rpm`):

  ```bash
  sudo dnf install ./Leaflet-*.x86_64.rpm
  ```

### 🤖 Android
Download **`Leaflet_…_android-arm64.apk`** on the phone and open it. Android asks
you to allow installs from the app you downloaded it with. It needs Android 7 or
later and a 64-bit ARM processor, which nearly all recent phones have. See
[Leaflet on Android](docs/android.md) for what it does and how to sync it.

Prefer to build it yourself? See [Getting started](#-getting-started).

`amd64`, `x64` and `x86_64` all mean a 64-bit Intel or AMD processor.

---

## 🧩 Browser extension

Save pages, links, open tabs and highlights from **Chrome, Edge, Brave and other
Chromium browsers**, or from **Firefox 140+**. The extension works with Leaflet
0.6.0 and later and is attached to each release. The Firefox
version is signed by Mozilla and updates itself. The extension is not listed in
the browser stores yet, so see [the extension guide](extension/README.md) for how
to install it.

The extension talks only to the Leaflet app on the same computer, and only after
you approve that browser in Leaflet. If Leaflet is closed, what you save waits in
the browser until you open it.

---

## 🔄 Updates

Leaflet 0.5.0 and later can update itself. Choose how in **Settings → Updates**:

| Mode | What it does |
| --- | --- |
| **Manual** (default) | Checks only when you press **Check for updates** |
| **Automatic** | Checks GitHub shortly after launch and every six hours, downloads new versions, and restarts to install them once Leaflet has been idle for two minutes |
| **Off** | Never checks |

Every update is verified against Leaflet's signing key before it is installed,
and your library is saved first. The `.deb` and `.rpm` versions need your
password to install, so Automatic downloads the update and then waits for you to
press **Update**.

On Android, Automatic downloads over Wi-Fi and installs while the phone is unused
(Android 12 and later). See [Leaflet on Android](docs/android.md#updating).

Using 0.4.0 or earlier? Those versions have no updater, so install 0.5.0 by hand
once. Your bookmarks are kept.

---

## 🗑️ Uninstall

> ⚠️ **Export your bookmarks before deleting Leaflet's data folder.** Since
> 0.4.0 that folder holds your bookmark library (`library.json`) **and** all of
> its daily backups, not just settings. Use **Export**
> (<kbd>Ctrl</kbd>+<kbd>E</kbd>) and save the file somewhere else first.

Removing the app and deleting its data are separate steps. If you might
reinstall Leaflet, leave the data folder alone.

### 🪟 Windows

Uninstall from **Settings → Apps → Installed apps** (select *Leaflet*). If the
uninstaller offers to delete application data, leave that unticked to keep your
bookmarks.

Data folder: `%APPDATA%\com.vanguardarts.leaflet`

### 🍎 macOS

Drag **Leaflet** out of **Applications** to the Trash.

Data folder: `~/Library/Application Support/com.vanguardarts.leaflet`

### 🐧 Linux

| Package | Uninstall |
| --- | --- |
| AppImage | delete the `.AppImage` file |
| Debian / Ubuntu / Mint (`.deb`) | `sudo apt remove leaflet` |
| Fedora / RHEL / openSUSE (`.rpm`) | `sudo dnf remove leaflet` |

Data folder: `~/.local/share/com.vanguardarts.leaflet` (not removed by
`apt` / `dnf`)

### Deleting your data

Once you have exported anything you want to keep, delete the data folder for
your platform. This **permanently removes your library and its backups**. A
`bookmarks.html` file you exported or linked elsewhere is not affected.

---

## ✨ Features

**Organize**
- **Nested collections** with colors, emoji icons and descriptions, in a collapsible sidebar
  tree. Drag to reorder or nest them.
- **Tags** on every bookmark, with autocomplete, nesting (`dev/rust`), a sidebar
  tag tree, and rename / merge / delete across the whole library.
- **Suggestions** for tags and the collection, worked out on your device from how
  you filed similar links.
- **Notes & favorites**: attach a note to any link and star the important ones.
- **Collection tools**: merge one collection into another, delete empty ones, and
  sort them all by name (0.9.1).
- **Smart views**: All bookmarks, Unsorted, Favorites, Recently added,
  Highlights, Reminders, Untagged, Duplicates, Broken links, and Trash.
- **Files**: keep PDFs, images, e-books and other files next to your links.
- **Bulk editing**: <kbd>Ctrl</kbd>/<kbd>Shift</kbd>-click or
  <kbd>Shift</kbd>+<kbd>↑↓</kbd> to select many, then move, tag, favorite,
  open, copy, re-check or delete them at once.
- **Drag & drop everywhere**: drop bookmarks on a collection, a tag (adds it),
  Favorites, Unsorted or Trash; reorder them in manual sort; drag links or files
  in from your browser or file manager.

**See**
- **Four layouts**: List, Cards (with cover images), Headlines (dense) and
  Moodboard (masonry), with seven sort orders and an optional "include nested
  collections" mode. Since 0.9.1, each collection remembers its own. The next
  release lets you choose which details to show, and a compact spacing.
- **Rich previews**: the desktop app fetches each page's title, description,
  preview image and favicon directly from the site, with no third-party
  services. You can turn this off for a fully offline UI.
- **Details panel**: edit the title, URL, note, tags and collection inline, and
  see the type, dates, last-opened time and link-check status. With nothing
  selected, it shows library stats, top sites and popular tags.

**Read**
- **Saved copies**: Leaflet keeps a clean, readable copy of the pages you save,
  images included, so they survive when the site does not. Pages saved through
  the extension are copied as you saw them, even behind a login.
- **Exact copies** (0.7.0) keep a page with its own layout, images and fonts, in
  one file that contains no scripts and needs no network.
- **Reader** with **highlights** in five colors and notes. Highlights made in the
  browser show up here, and the other way round.
- **PDF and EPUB reader** (0.9.1) with highlights and notes. A PDF or EPUB
  behind a link can be saved and read the same way.
- **Reader look and formatted notes** (next release): font, text size, line width and
  page color, and notes in Markdown.
- **Reminders** for links you want to come back to. On a
  computer they appear while Leaflet is running, and missed ones at the next
  start. On Android they also appear when Leaflet is closed.

**Find**
- **Search with operators**: `#tag`, `site:`, `type:video|article|image|document|audio`,
  `is:favorite|broken|untagged|duplicate|noted|unvisited|highlighted|archived|reminder|file`, `in:collection`,
  `after:` / `before:` dates, `"exact phrases"` and `-negation`. Search covers
  titles, URLs, notes, descriptions, tags, highlights and the text of saved
  copies. From 0.7.0 it also looks inside PDF, EPUB, Word, PowerPoint,
  OpenDocument and text files. 0.9.1 adds the transcripts of videos
  saved with the extension.
- **Filter menu and more operators** (0.9.1): filter by type, tag and date
  with counts, `match:or` for any of the words, `title:`, `note:`, `link:`,
  `excerpt:`, `highlight:`, `created:2024-05` and `updated:>2024`. Raindrop's own
  operators work too.
- **Saved searches** that stay in the sidebar.
- **Large libraries**: tested with 5,500 and 55,000 bookmarks.
- **Command palette** (<kbd>Ctrl</kbd>+<kbd>K</kbd>): jump to any collection,
  tag, bookmark or action.

**Maintain**
- **Duplicate finder** with one-click merge. It keeps the oldest copy and folds
  in the other copies' tags, notes and favorite flag.
- **Broken-link checker**: concurrent, native, and polite (HEAD first, then GET). The
  next release can check by itself and lets you choose what counts as broken.
- **Trash** that restores items to their original collection and empties itself
  after a configurable number of days.
- **Undo / redo** for every change (100 steps), **automatic saving** to the
  app-data folder, and **daily rotating backups** (last 14 days, restorable from
  Settings). Since 0.9.1 they can also be copied to a second folder.

**In your language** (0.9.1)
- English, German, Spanish and French. Leaflet follows your system, and you can
  choose in Settings. [Add yours](CONTRIBUTING.md#translations).

**Connect**
- **Scripts and AI assistants** (0.7.0): a local API and an MCP server let tools you
  approve search and organize your library, read-only unless you say otherwise.
  See [the API guide](docs/api.md).

**Sync and share**
- **Sync between devices** through a folder you already share with Syncthing,
  Nextcloud, Dropbox or similar, with no account. Changes made on two devices
  are merged field by field.
- **Share a collection** as a single web page with a search box, ready to send or
  upload, or as an RSS feed (0.7.0). Notes and highlights stay out unless you
  include them.

**Import / export**
- **Import** browser HTML (Chrome, Firefox, Safari, Edge…), **Raindrop.io**,
  **Pocket** and **Pinboard** exports (HTML or JSON), **CSV**, Leaflet JSON
  backups, or any text containing URLs. Tags, notes, covers and favorites come
  along. Imports land in a new collection, so nothing is overwritten.
- **More sources** (0.9.1): Instapaper, Readwise Reader, Diigo, Toby,
  Omnivore, Evernote web clips, and Firefox and Chromium bookmark files.
- **Export** the whole library or a single collection to Netscape HTML, lossless
  Leaflet JSON, Raindrop-compatible CSV, or Markdown. The next release adds stored
  files as a ZIP and highlights as CSV.
- **Linked file sync**: open a `bookmarks.html` and Leaflet updates it after
  every change, so it stays a plain file you own.

**Stay current**
- **Built-in updates**: automatic, manual or off, signed and verified.

**Feel**
- Dark & light themes, 7 accent palettes, a guided first-run tour, and
  keyboard shortcuts for nearly everything.

### Keyboard shortcuts

| Action | Shortcut |
| --- | --- |
| Command palette | <kbd>Ctrl</kbd>/<kbd>⌘</kbd> + <kbd>K</kbd> |
| Search | <kbd>Ctrl</kbd>/<kbd>⌘</kbd> + <kbd>F</kbd> or <kbd>/</kbd> |
| Add bookmark / new collection | <kbd>Ctrl</kbd> + <kbd>N</kbd> / <kbd>Ctrl</kbd> + <kbd>Shift</kbd> + <kbd>N</kbd> |
| Save links from the clipboard | <kbd>Ctrl</kbd> + <kbd>V</kbd> (outside a text field) |
| Move through bookmarks | <kbd>↑</kbd> <kbd>↓</kbd> or <kbd>J</kbd> <kbd>K</kbd> (add <kbd>Shift</kbd> to extend) |
| Open selected | <kbd>Enter</kbd> (or double-click / middle-click) |
| Read the saved copy | <kbd>R</kbd> |
| Edit title · favorite · tag · move | <kbd>E</kbd> · <kbd>F</kbd> · <kbd>T</kbd> · <kbd>M</kbd> |
| Move to trash | <kbd>Delete</kbd> |
| Select all | <kbd>Ctrl</kbd> + <kbd>A</kbd> |
| Undo / redo | <kbd>Ctrl</kbd> + <kbd>Z</kbd> / <kbd>Ctrl</kbd> + <kbd>Shift</kbd> + <kbd>Z</kbd> |
| Layouts | <kbd>1</kbd> list · <kbd>2</kbd> cards · <kbd>3</kbd> headlines · <kbd>4</kbd> moodboard |
| Import · export · settings | <kbd>Ctrl</kbd> + <kbd>I</kbd> · <kbd>Ctrl</kbd> + <kbd>E</kbd> · <kbd>Ctrl</kbd> + <kbd>,</kbd> |
| Save / open & link a bookmarks file | <kbd>Ctrl</kbd> + <kbd>S</kbd> / <kbd>Ctrl</kbd> + <kbd>O</kbd> |
| All shortcuts | <kbd>?</kbd> |

---

## 🖱 Using Leaflet

- **Browse**: pick a smart view, collection or tag in the sidebar. The main pane
  lists its bookmarks, and the details panel on the right edits the selection.
- **Save a link**: click **＋ Add**, press <kbd>Ctrl</kbd>+<kbd>N</kbd>, paste a
  URL anywhere, or drag a link in from your browser.
- **Organize**: drag bookmarks onto a collection (or a tag, Favorites or Trash).
  Drag collections in the sidebar to reorder or nest them. Right-click anything
  for more options.
- **Select many**: <kbd>Ctrl</kbd>-click, <kbd>Shift</kbd>-click, or tick the
  checkbox that appears on hover. A bulk-action bar appears above the list.
- **Open**: double-click, middle-click, or press <kbd>Enter</kbd>.
- **Undo**: every change can be undone, and redone.

---

## 🖼 Screenshots

<p align="center">
  <img src="docs/screenshots/hero-dark.png" alt="Leaflet — dark theme" width="820" />
</p>

<table>
  <tr>
    <td><img src="docs/screenshots/highlights.png" alt="Leaflet — Highlights, reminders and nested tags" /></td>
    <td align="center"><img src="docs/screenshots/extension.png" width="300" alt="Leaflet — Browser extension" /></td>
  </tr>
  <tr>
    <td align="center"><sub>Highlights, reminders, saved searches and nested tags</sub></td>
    <td align="center"><sub>The browser extension</sub></td>
  </tr>
  <tr>
    <td><img src="docs/screenshots/search.png" alt="Leaflet — Search with operators" /></td>
    <td><img src="docs/screenshots/command-palette.png" alt="Leaflet — Command palette" /></td>
  </tr>
  <tr>
    <td align="center"><sub>Search operators, with details on the right</sub></td>
    <td align="center"><sub>Command palette (Ctrl+K)</sub></td>
  </tr>
  <tr>
    <td><img src="docs/screenshots/cards-dark.png" alt="Leaflet — Cards layout" /></td>
    <td><img src="docs/screenshots/hero-light.png" alt="Leaflet — Light theme" /></td>
  </tr>
  <tr>
    <td align="center"><sub>Cards layout, before preview images are fetched</sub></td>
    <td align="center"><sub>Light theme</sub></td>
  </tr>
  <tr>
    <td><img src="docs/screenshots/accent-ocean-dark.png" alt="Leaflet — Ocean accent, dark" /></td>
    <td><img src="docs/screenshots/tour-choice.png" alt="Leaflet — First-run tour" /></td>
  </tr>
  <tr>
    <td align="center"><sub>Ocean accent (dark), one of 7 palettes</sub></td>
    <td align="center"><sub>First-run tour with optional sample data</sub></td>
  </tr>
</table>

<p align="center">
  <img src="docs/screenshots/android.png" alt="Leaflet — Android app" width="560" /><br />
  <sub>The Android app</sub>
</p>

<sub>Screenshots show a small set of generic sample bookmarks — never any real
user data. Leaflet ships and launches empty.</sub>

---

## 🚀 Getting started

### Prerequisites

- [Node.js](https://nodejs.org) 18+
- [Rust](https://rustup.rs) (stable) — for the native build
- Tauri's Linux system deps: `webkit2gtk-4.1`, `gtk3`, and friends
  (see the [Tauri prerequisites](https://tauri.app/start/prerequisites/))

### Run the UI in the browser (fastest)

```bash
npm install
npm run dev
```

This opens the app at `http://localhost:1420` in your browser, where import works
via a file picker and export via download. Page previews, link checking and
backups need the native desktop app (they run in the Rust backend).

### Run the tests

```bash
npm run check                                   # type-check + frontend and extension tests
npm run extension                               # build the extension into extension/dist/
cargo test --manifest-path src-tauri/Cargo.toml # backend tests
cargo test --manifest-path src-tauri/Cargo.toml -- --ignored  # live-network smoke test
```

### Run the native desktop app

```bash
npm run tauri dev
```

### Build a release binary

```bash
npm run tauri build -- --config '{"bundle":{"createUpdaterArtifacts":false}}'
```

The option skips signed update files, which need the maintainers' key.

Installers/bundles for your platform are written to `src-tauri/target/release/bundle/`.

---

## 🧱 Tech stack

- **[Tauri 2](https://tauri.app)** — small, secure Rust shell
  (Windows, macOS, Linux, Android)
- **TypeScript** (strict) + **Vite** — frontend tooling
- **Hand-built CSS design system** — no UI framework; a small, auditable,
  dependency-light codebase
- **No telemetry, no accounts, no cloud.** Your library stays on your machine,
  unless you turn on sync and choose a shared folder. Network requests go only to
  the sites you bookmark (page previews, favicons, saved copies and link checks)
  and to GitHub when checking for updates, which is manual unless you choose
  otherwise. Automatic link checks (next release) are off until you turn them on. All of these can be switched off in Settings.
- **AI assistants only if you connect one.** Leaflet contains no AI. An assistant
  you give an access token may send what it reads to its own provider.
- **The browser connection** listens only on this computer (`127.0.0.1`), refuses
  web pages, and accepts only browsers you approved. You can disconnect them or
  switch it off in **Settings → Browser extension**.
- **Rust backend** (`reqwest` + rustls) for metadata fetching, link checking
  and crash-safe storage
- **Vitest** for the parser, formats, search, views and store

---

## 📁 File format & storage

Your library is saved automatically as JSON in the app-data folder
(`library.json`, plus `backups/library-YYYY-MM-DD.json` for the last 14 days).
Saved copies of pages are in `pages/` and files you added in `files/`. The daily
backups cover the library, not those two folders. Use **Export** for a portable
copy at any time.

Leaflet also reads and writes the **Netscape Bookmark File** format used by
every browser. It writes the common extensions understood by Raindrop.io,
Pinboard and Firefox, so tags, notes and favorites survive a round trip:

```html
<!DOCTYPE NETSCAPE-Bookmark-file-1>
<TITLE>Bookmarks</TITLE>
<H1>Bookmarks Menu</H1>
<DL><p>
    <DT><H3 ADD_DATE="…" LAST_MODIFIED="…">My Folder</H3>
    <DL><p>
        <DT><A HREF="https://example.com" ADD_DATE="…" TAGS="docs,web" DATA-IMPORTANT="true" DATA-COVER="https://…">Example</A>
        <DD>A note about this link
    </DL><p>
</DL><p>
```

Link a file with **Import → Open & link** (<kbd>Ctrl</kbd>+<kbd>O</kbd>) and
Leaflet writes every change back to it: a plain-text file you can inspect,
version, sync, or edit by hand.

---

## 🗺 Roadmap

See [ROADMAP.md](ROADMAP.md) for what's next, including how Leaflet compares with
Raindrop.io today.

---

## 🤝 Contributing

Contributions are welcome. Please open an issue to discuss larger changes before
opening a pull request.

---

## ❤️ Support

Leaflet is free software and will always be. If it's useful to you, consider
supporting its development:

- **GitHub Sponsors** — see [`.github/FUNDING.yml`](.github/FUNDING.yml)

Every bit helps keep a small independent studio making friendly, open tools.

---

## 📄 License

[GPL-3.0-or-later](LICENSE) © 2026 [Vanguard Arts SRL](https://vanguardarts.vip/).

Leaflet is free software: you can redistribute and/or modify it under the terms
of the GNU General Public License as published by the Free Software Foundation,
either version 3 of the License, or (at your option) any later version.
Derivative works must remain open under the same license.

## Vanguard Arts

Leaflet is made by **Vanguard Arts SRL**.

- **Website:** https://vanguardarts.vip/
- **Contact and support:** https://vanguardarts.vip/contact
