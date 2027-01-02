# Contributing to Leaflet

Thanks for your interest in improving Leaflet! This document explains how to
report problems, propose changes, and get the app running for development.

## Ways to contribute

- **Report bugs** — open an issue with steps to reproduce, what you expected,
  and what actually happened. Include your distro and Leaflet version.
- **Request features** — open an issue describing the problem you want solved
  (not just the feature), so we can find the best shape for it together.
- **Improve docs** — README, this file, comments; all fixes welcome.
- **Write code** — see the workflow below.

For larger changes, please open an issue to discuss the approach *before*
opening a pull request. It saves everyone time.

## Development setup

### Prerequisites

- [Node.js](https://nodejs.org) 18+
- [Rust](https://rustup.rs) (stable toolchain) — only needed for the native build
- On Linux, Tauri's system dependencies:
  `webkit2gtk-4.1`, `gtk-3`, `libayatana-appindicator3`, `librsvg2`, `patchelf`.
  See the [Tauri prerequisites](https://tauri.app/start/prerequisites/) guide for
  your distro.

### Run the frontend in a browser (fastest for UI work)

```bash
npm install
npm run dev
```

Opens at `http://localhost:1420`. In the browser, import uses a file picker and
export triggers a download. No Rust needed.

### Run the native desktop app

```bash
npm run tauri dev
```

### Build release bundles

```bash
npm run tauri build
```

Bundles are written to `src-tauri/target/release/bundle/`.

### Android

You need Java 21, the Android SDK (platform 37, build tools, platform tools) and
the NDK, with `JAVA_HOME`, `ANDROID_HOME` and `NDK_HOME` set, plus the Rust
targets for the phones you build for:

```bash
rustup target add aarch64-linux-android armv7-linux-androideabi x86_64-linux-android i686-linux-android
npm run tauri android build -- --debug --target aarch64 --apk
```

The APK is written to
`src-tauri/gen/android/app/build/outputs/apk/universal/debug/`. Install it with
`adb install -r <file>`. Debug builds are signed with a key made on your own
computer, so Android will not install a build from another computer over it.

The Android project in `src-tauri/gen/android/` is edited by hand and committed.
Don't run `tauri android init` over it.

## Code layout

```
src/
  model.ts     — data types (Node, Library, TrashEntry) + pure tree helpers
  parser.ts    — Netscape bookmarks-file parse/serialize (Raindrop/Pinboard extensions)
  formats.ts   — JSON / CSV / Markdown / URL-list import & export, format sniffing
  importers.ts — other apps' JSON and Evernote files (pure, tested)
  filters.ts   — what the filter menu offers (pure, tested)
  urls.ts      — URL normalization (duplicates), domains, content-type detection
  search.ts    — search query language (parse + match)
  views.ts     — smart views, collection contents, filtering & sorting (pure)
  store.ts     — app state, undoable mutations, persistence
  backend.ts   — Tauri command bridge (storage, metadata, link checks) + fallbacks
  actions.ts   — user-level actions (open, enrich, check links, files)
  dialogs.ts   — add / move / export / settings / command palette / help dialogs
  page-copy.ts — readable page copies: extract and sanitize (pure, tested)
  pages.ts     — saving copies, searching in them, the reader
  mark-text.ts — find and mark passages (also used by the extension)
  note.ts      — shows notes with simple Markdown (pure, tested)
  reader-look.ts — font, size and colors of the reader
  link-check.ts — what counts as a broken link, automatic checks
  reminders.ts — reminder dialog and notifications
  suggest.ts   — local tag and collection suggestions
  share-page.ts — export a collection as a web page
  phone.ts     — Android: drawer, back button, links from the Share menu
  file-text.ts — text of PDF, EPUB and office files, for search
  sync-merge.ts — merging libraries field by field (pure, tested)
  sync.ts      — reads and writes the shared folder
  bridge.ts    — answers the browser extension
  connect-ui.ts — extension and sync sections in Settings
  updater.ts   — update modes and flow (pure, tested)
  updates-ui.ts — connects the updater to Tauri, the toolbar and Settings
  ui.ts        — tiny DOM helpers: h(), toasts, modals, menus
  icons.ts     — inline SVG icons
  main.ts      — controller: shell, sidebar, item views, inspector, DnD, keyboard
  tutorial.ts  — first-run tour
  styles.css   — the whole design system (no UI framework)
src-tauri/src/
  lib.rs       — registers plugins + commands
  net.rs       — fetch_page, check_links (reqwest + rustls)
  storage.rs   — load/save library.json atomically, daily backups
  archive.rs   — saved pages, files, and the shared sync folder
  folder.rs    — a sync folder on disk, or one picked on Android
  device.rs    — Android: calls into DevicePlugin.kt
  bridge.rs    — local HTTP server for the browser extension, pairing
src-tauri/gen/android/ — the Android project (DevicePlugin.kt, manifest, icons)
extension/     — browser extension; `npm run extension` builds it
tests/         — Vitest suites (run with `npm test`)
```

## Releases and the updater signing key

Set the new version in `package.json`, `package-lock.json`,
`src-tauri/Cargo.toml`, `src-tauri/Cargo.lock` and `src-tauri/tauri.conf.json`,
add a `CHANGELOG.md` entry, merge, then push a `vX.Y.Z` tag. CI builds every
platform into a draft and publishes it once all installers and the signed
`latest.json` are present.

### Translations

Texts are in `src/locales`, one JSON file for each language, looked up by the
English wording. The current ones were not written by native speakers, so
corrections are welcome. To add a language:

1. Copy `src/locales/de.json` to your language code and translate the values.
   Keep `{0}` and the HTML tags. Where German has a `|`, list the plural forms of
   your language in the order one, two, few, many, other.
2. Add its name to `LANGUAGES` in `src/i18n.ts`.
3. Run `npm run check`, which reports missing or broken texts.

The browser extension has its own texts in `extension/locales`, in the same way. Add
the language to `extension/src/i18n.ts` too.

In the code, wrap texts in `tr("…")`, or `trn(n, "one", "many")` for counts.

### Signed files

The Firefox extension and the Android app are signed by the maintainer, and the
release stays a draft until they are attached. On the commit you will tag:

1. `npm run extension:sign` sends the extension and its source to Mozilla and waits.
   It asks once for an API key from
   [addons.mozilla.org](https://addons.mozilla.org/developers/addon/api/key/).
   Mozilla signs each version number once and usually answers within minutes, but
   it can take a day, so do this before you push the tag.
   With `-- --list`, the version is also published on addons.mozilla.org, with the
   texts in `extension/store/listing.json`. The first time, upload the screenshots
   in that folder in the Developer Hub. Installed copies then get their updates
   from there.
2. Build the Android app (`npm run tauri android build -- --target aarch64 --apk`),
   then sign it with `zipalign -P 16 -f 4` and `apksigner sign`. Always use the same
   key, or phones refuse the update.
3. Push the tag, then attach the files:
   `gh release upload vX.Y.Z extension/signed/* Leaflet_X.Y.Z_android-arm64.apk`.
   If the **publish** job ran before that, re-run it.

### Updater key

Updates are signed. The public key is `plugins.updater.pubkey` in
`src-tauri/tauri.conf.json`; the private key is the `TAURI_SIGNING_PRIVATE_KEY`
repository secret, and the maintainer keeps an offline copy. **If that key is
lost, installed copies can never be updated automatically again.** Never commit
it.

`npm run tauri build` needs the key. To build without it:

```bash
npm run tauri build -- --config '{"bundle":{"createUpdaterArtifacts":false}}'
```

## Style and conventions

- **TypeScript is strict.** `npm run check` (type-check + tests) and
  `cargo test --manifest-path src-tauri/Cargo.toml` must pass.
- **No UI framework** by design — keep the frontend small and auditable.
- Keep diffs focused; one change per pull request where possible.
- All library changes go through `mutate()` in `store.ts` so they are undoable
  and persisted. Keep `views.ts`, `search.ts`, `formats.ts` and `parser.ts` pure
  and covered by tests.
- Rendering emits `data-*` attributes; event handling uses delegated listeners
  in the controller.
- Match the existing formatting (see `.editorconfig`).

## Pull requests

1. Fork the repo and create a branch (e.g. `feature/your-thing`).
2. Make your change and make sure `npm run build` passes.
3. If it changes user-visible behavior, update the README and add a
   `CHANGELOG.md` entry under an "Unreleased" heading.
4. Open the PR with a clear description of what and why.

## License

By contributing, you agree that your contributions are licensed under
[GPL-3.0-or-later](LICENSE), the same license as the project.

## Support

Leaflet is free software. If you'd like to support its development, see
[`.github/FUNDING.yml`](.github/FUNDING.yml) or
[GitHub Sponsors](https://github.com/sponsors/VanguardArts).
