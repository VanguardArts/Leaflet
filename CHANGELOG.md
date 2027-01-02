# Changelog

All notable changes to Leaflet are documented here. This project follows
[Semantic Versioning](https://semver.org) and the spirit of
[Keep a Changelog](https://keepachangelog.com).

## [Unreleased]

## [0.10.0] - 2027-01-02

### Added
- **Choose what each view shows**: cover, icon, description, tags, website,
  collection and date, with comfortable or compact spacing. Each collection
  remembers its own.
- **Reader look**: three fonts, text size, line width and page color (like the app,
  white, sepia or black), for saved copies and EPUB files.
- **Formatted notes**: headings, lists, quotes, bold, italic, code and links, in
  Markdown. Click a note to edit it.
- **Automatic link checks**, every month, three months or six months, a few links a
  minute. Off until you turn them on in Settings.
- **Choose what counts as a broken link**: only missing pages, missing sites too, or
  any error.
- **Search finds collections and tags** by name, shown above the results. The new
  `info:` operator looks in titles and descriptions.
- **Export stored files** as a ZIP with a folder for each collection, and highlights
  as a CSV spreadsheet.
- **Shared web pages** can leave out covers, descriptions or tags, and can have a
  fixed light or dark theme.
- **AI assistants** can now rename and delete tags, change, merge and trash
  collections, edit many bookmarks at once, and manage highlights and reminders.
- **Android: share files and images to Leaflet**, one or several at a time.
- **Extension**: choose which open tabs to save, with tags; set a reminder when you
  save; German, Spanish and French.

### Changed
- Slow sites and server errors no longer mark a link as broken, unless you choose
  **Any error or timeout**. A check without a connection marks nothing.

### Fixed
- Pressing <kbd>Esc</kbd> in a menu over a window closed the window too.
- Some texts stayed in English in other languages.

## [0.9.2] - 2027-01-02

For Firefox, this release again comes with the extension of 0.8.0, which works with
it. The newer one is still being reviewed by Mozilla.

### Changed
- **Android: updates install by themselves.** With **Automatic** in Settings →
  Updates, Leaflet downloads a new version over Wi-Fi and installs it while the
  phone is unused. With **Manual**, one tap on **Download and install** is enough.
  Since Android 12 there is no question each time. The update window no longer
  links to GitHub on phones.

## [0.9.1] - 2027-01-01

0.9.0 was not published, because its Windows installer could not be built. For
Firefox, this release comes with the extension of 0.8.0, which works with it. The
extension changes below reach Firefox when Mozilla has reviewed the new version.

### Added
- **Read and highlight PDF and EPUB files** inside Leaflet, with notes and five
  colors, as on web pages. It remembers where you stopped reading.
- **Save a copy of a PDF or EPUB behind a link.** It is kept on your computer and
  becomes searchable.
- **German, Spanish and French.** Leaflet follows the language of your system;
  choose another in Settings. The browser extension is still in English.
- **Android: updates inside the app**, with the same choice as on computers:
  automatic checks, manual, or off. Android asks before installing.
- **Extension: a side panel** to save, highlight and search beside the page.
- **Extension: save with one click**, if you turn it on in its settings.
- **Extension: video transcripts.** A transcript that is open on YouTube, or the
  captions of an ordinary web player, is kept and searched with the saved page.
- **Filter menu** next to the sort order: narrow any view by type, tag, date and
  more, with counts, and combine as many as you like.
- **More search operators**: `match:or` finds any of the words instead of all,
  `title:`, `note:`, `link:`, `excerpt:` and `highlight:` look in one place, and
  `created:` and `updated:` take a year, month or day. Raindrop's own operators
  are understood as well.
- **Merge a collection** into another, **delete empty collections**, and **sort all
  collections** by name.
- **Import** from Instapaper, Readwise Reader, Diigo, Toby, Omnivore, Evernote web
  clips, the bookmark files of Firefox and Chromium browsers, and most other lists
  of links in JSON.
- **Export** only the selected bookmarks, only your highlights, or plain links.
- **A second backup folder**, such as another drive, which gets a copy of the
  library once a day (on computers).
- **Find in the Wayback Machine** for any bookmark, useful when its link is broken.
- **Resizable sidebar and details panel.** Double-click the edge to reset.
- Remove a tag from several bookmarks at once from their menu.

### Fixed
- Searching for a title that contains `#`, such as "Question #12 – Heart", now finds
  it. `#12` used to mean only the tag "12". The same goes for titles with a word
  such as "-Live", which used to exclude that word.
- Typed dashes, quotes and apostrophes also find the typographic ones (– “ ” ’).
- Counts of one no longer read "1 collections".

### Changed
- Each collection, tag and saved search remembers its own layout and order.
  Others keep sharing one.
- Collections are renamed in place, and the sidebar tree works with the arrow keys.

## [0.8.0] - 2027-01-01

### Added
- **Android app**, the first release: the whole library on your phone, a **Save to
  Leaflet** entry in the Share menu, saved and exact copies, highlights, files, and
  reminders that appear when Leaflet is closed. It syncs with your computers
  through the same shared folder. See [docs/android.md](docs/android.md).

### Changed
- The Firefox extension updates itself from now on.
- The Firefox extension states which data it handles. Nothing new is sent: it
  still goes only to Leaflet on your computer.

### Fixed
- **Firefox installs the extension.** Mozilla now signs it. Before, Firefox refused
  it because it could not be verified.
- **Save a readable copy of new bookmarks** now also applies to links added in the
  app. Before, it worked only for pages saved with the browser extension.
- PDF text can be read on systems with an older WebView.
- A file one device can't read is no longer marked as having no text for the
  other devices you sync with.

## [0.7.0] - 2026-12-31

### Added
- **Search inside files**: PDF, EPUB, Word, PowerPoint, OpenDocument, web and text
  files you added are searched along with everything else. Scanned PDFs without
  a text layer have no text to find.
- **Exact copies** of pages, with their own layout, images and fonts. Right-click a
  bookmark → **View exact copy**, or turn on **Also keep an exact copy** in
  Settings. Copies contain no scripts and load nothing from the network.
- **Access for scripts and AI assistants** on the same computer, through a local
  API and the Model Context Protocol, with tokens that are read-only unless you
  decide otherwise. See [docs/api.md](docs/api.md).
- **RSS feed** export for a collection or the whole library.

### Changed
- Searching from the browser extension also looks inside saved pages and files.
- Leaflet says so when a page can only be saved with the browser extension.

## [0.6.0] - 2026-12-31

### Added
- **Browser extension** for Chromium browsers and Firefox 140+: save pages, links
  and open tabs, highlight text, search from the address bar, and import the
  browser's bookmarks. It connects only to Leaflet on the same computer, after
  you approve it, and keeps what you save while Leaflet is closed.
- **Saved copies** of pages with images, a **reader**, and search inside them.
- **Highlights** in five colors with notes, and a Highlights view.
- **Reminders**, with a system notification while Leaflet is running.
- **Sync between computers** through a folder you share with any service.
- **Files**: add PDFs, images, e-books and other files to your library.
- **Share a collection** as a searchable web page.
- **Saved searches**, a **nested tag tree**, **emoji icons** for collections, and
  tag and collection **suggestions**.
- **Clean up storage** in Settings removes copies and files you no longer use.

### Changed
- Much faster with large libraries: counting and searching 5,500 bookmarks took
  about 290 ms and now takes about 5 ms, and lists draw only what is on screen.
- Renaming or deleting a tag also applies to its sub-tags.
- The app window has a strict content security policy.

### Fixed
- A library file that can't be read is never overwritten with an empty one.
- Dropdowns were unreadable on Linux desktops with a light theme.
- <kbd>Esc</kbd> closes only the window in front.

### Upgrading
- Your library is kept as it is. New bookmarks get a saved copy by default, which
  uses disk space; turn it off in Settings. For existing ones, use
  **Tools → Save copies of all pages**.

## [0.5.0] - 2026-12-17

### Added
- **In-app updates** with three modes in Settings → Updates: **Automatic**,
  **Manual** (the default) and **Off**. Updates come from GitHub Releases and are
  verified against Leaflet's signing key. Your library is saved before
  installing, and an automatic restart waits until Leaflet has been idle for two
  minutes with no dialog open.
- **Update** button in the toolbar when a new version is available, and **Check
  for updates** in the command palette.

### Changed
- Credits now name Vanguard Arts SRL.
- Releases are published only once every platform's installers are ready.

### Fixed
- The README's uninstall notes now warn that the data folder holds your library
  and its backups.

### Upgrading
- Versions before 0.5.0 have no updater. Install this one by hand; later versions
  can update themselves.

## [0.4.0] - 2026-12-13

A ground-up rework into a full-featured, Raindrop-style bookmark manager.

### Added
- **Three-pane workspace**: a sidebar with smart views, nested collections and
  tags; a main list; and a details panel.
- **Smart views**: All bookmarks, Unsorted, Favorites, Recently added, Untagged,
  Duplicates, Broken links, Trash.
- **Tags** (autocomplete; rename/merge/delete library-wide), **notes**,
  **favorites**, and **collection colors & descriptions**.
- **Four layouts** (List, Cards, Headlines, Moodboard), **seven sort orders**, and
  an "include nested collections" toggle.
- **Search operators**: `#tag`, `site:`, `type:`, `is:`, `in:`, `after:`,
  `before:`, quoted phrases and `-negation`, with highlighted matches.
- **Command palette** (Ctrl+K) and many new keyboard shortcuts (J/K, F, T, M, E,
  1–4, Ctrl+Shift+Z…).
- **Multi-select and bulk actions**: move, tag, favorite, open, copy, refresh,
  check, delete.
- **Drag & drop** of bookmarks onto collections, tags, Favorites, Unsorted and
  Trash; manual reordering in lists; drag-in of links and files from outside.
- **Quick save**: paste a URL anywhere, or use the Add dialog. It fetches the
  title, description, cover and favicon, and warns when a link is already saved.
- **Native page-metadata fetching** and a concurrent **broken-link checker** in
  the Rust backend.
- **Duplicate detection** (URL normalization strips `www`, tracking parameters,
  fragments and trailing slashes) and **one-click merge**.
- **Trash** with restore-to-origin and auto-purge after N days.
- **Redo**, labelled undo/redo, and toasts with an "Undo" action.
- **Crash-safe storage** in the app-data folder (atomic writes) with **daily
  backups** (14 kept) that can be restored from Settings.
- **Import**: Raindrop/Pocket/Pinboard HTML (tags, notes, covers, favorites),
  Pinboard JSON, CSV, Leaflet JSON, and plain URL lists. Imports go into a new
  collection instead of replacing the library.
- **Export**: Netscape HTML (with tags/notes), lossless JSON, Raindrop-compatible
  CSV, and Markdown, for the whole library or a single collection.
- **Linked file sync**: optionally keep a `bookmarks.html` updated after every
  change.
- **Settings** dialog (appearance, privacy/network, library, backups) and an
  overview panel with library stats, top sites and popular tags.
- **Test suite**: Vitest for the frontend (parser, formats, search, views, store,
  metadata) and Rust unit tests; both run in CI.

### Changed
- The library is now stored as JSON in the app-data folder rather than
  `localStorage`, which lifts the ~5 MB limit. Existing autosaved libraries are
  migrated automatically on first launch.
- The Netscape parser now reads `TAGS`, `<DD>` notes, `LAST_VISIT`,
  `DATA-COVER`, `DATA-IMPORTANT` and ms/µs timestamps, and the serializer writes
  them back.
- The tutorial has been rewritten for the new interface, and the sample
  bookmarks now include tags, notes and favorites.

## [0.3.2] - 2026-11-21

### Changed
- Added real application screenshots to the README.

## [0.3.1] - 2026-11-14

### Changed
- **The first-run tour now only appears on a genuinely empty library.** A
  returning user who already has bookmarks (e.g. restored from autosave after an
  upgrade) is no longer greeted with a "start fresh" wizard; their onboarding is
  simply marked as seen. The tour can still be opened any time via the "?"
  button or the empty-state "Take the tour" button.

## [0.3.0] - 2026-11-14

### Added
- **First-run tutorial wizard.** A short, skippable, 6-step tour teaches the
  tree, drag-and-drop, editing, search, themes, and import/export — with a
  static demo tree, keyboard navigation (←/→, Enter, Esc), and progress dots.
- **"?" tour button** in the toolbar and a **"Take the tour"** button on the
  empty state, so the tutorial can be reopened at any time.

### Changed
- **Leaflet now starts completely empty.** No seed, sample, or dummy bookmarks
  are loaded on first launch or install. On the final tour step you can
  *optionally* load a small generic sample set to practice with (opt-in, and
  undoable) — but the default is a clean slate.

## [0.2.0] - 2026-11-14

### Added
- **Windows and macOS builds.** The release pipeline now cross-compiles native
  installers for **Windows** (`.msi` / NSIS `.exe`), **macOS** (`.dmg` for both
  Apple Silicon and Intel), and **Linux** (`.AppImage` / `.deb` / `.rpm`), all
  uploaded to each release.
- Windows and macOS install instructions in the README.

### Notes
- Windows and macOS builds are currently **unsigned**, so Windows SmartScreen
  and macOS Gatekeeper will show a one-time warning on first launch. This is
  normal for free/open-source apps that have not purchased a code-signing
  certificate.

## [0.1.2] - 2026-11-14

### Fixed
- **Drag-and-drop reordering now works reliably on Linux.** Two issues combined
  to break it entirely:
  - The drag handle was collapsed to **zero width** by an incorrect
    `flex: 0 0 0`, so there was nothing to grab.
  - Reordering now uses **mouse events + hit-testing** instead of the native
    HTML5 drag-and-drop API, which is unreliable in the WebKitGTK webview.
- **You can now press and drag anywhere on a row** (not just the grip handle).
  A small movement threshold keeps click-to-select and double-click-to-open
  working as before. The 6-dot grip remains as a visual affordance.
- **Double-click to open / expand now works.** The native `dblclick` event does
  not fire reliably in WebKitGTK after a re-render, so double-clicks are now
  detected manually from consecutive clicks.
- **"Open link"** opens the URL in the system default browser via the Tauri
  opener plugin (previously a blocked `window.open` call).

### Changed
- The drag grip is now always faintly visible (full opacity on hover).
- The empty expand/collapse spacer on bookmark rows is no longer interactive,
  so it no longer reads as a stray "checkbox."

## [0.1.1] - 2026-11-13

### Fixed
- Added the Tauri **opener** plugin so bookmark links open in the system
  browser. (`window.open` is blocked inside the Tauri webview.)

## [0.1.0] - 2026-11-13

### Added
- Initial release of **Leaflet**.
- Bookmark tree editor with a three-zone layout (tree / inspector / toolbar).
- Nested folders with expand/collapse and live child counts.
- Instant search with auto-expanding matches and highlighted hits.
- Add, rename, delete, and re-URL bookmarks and folders; inline rename.
- Netscape bookmarks-file import and export (browser-compatible).
- Auto-save to local storage and a 100-step undo history.
- Dark and light themes with 7 accent palettes (Leaf, Ocean, Berry, Ember,
  Rose, Cyan, Slate) and color-aware link colors.
- Keyboard shortcuts for search, save, open, undo, rename, delete, and
  open-link.
- Netscape parser verified to round-trip losslessly.
