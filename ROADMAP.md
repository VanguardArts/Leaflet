# Leaflet roadmap

Leaflet aims to replace Raindrop.io for people who want their bookmarks on their
own computer. This page says what is still missing, so you can judge whether it
replaces Raindrop for you.

## Compared with Raindrop.io (January 2027)

✅ has it · 🟡 partly · ❌ missing. "Next" means it is on `main` and comes with the
next release.

| Raindrop feature | Leaflet |
| --- | --- |
| Collections, tags, notes, favorites, four layouts, bulk editing | ✅ |
| A layout for each collection, merging collections | ✅ Next |
| Search operators, "any of these" searches, filters with counts | ✅ Next |
| Browser extension, keyboard shortcuts, address bar search | ✅ Chromium and Firefox (signed by Mozilla). Not in the stores yet |
| Highlights with notes (notes: Pro) | 🟡 on web pages and saved copies. Not inside PDF and EPUB files |
| Permanent copies of pages (Pro) | ✅ readable and exact copies |
| Search inside pages (Pro) | 🟡 pages with a saved copy, PDF, EPUB and office files. Not video transcripts |
| Search by meaning (Pro) | ❌ |
| AI assistant (Pro) | 🟡 assistants you connect yourself, over MCP |
| Tag and collection suggestions (Pro) | ✅ from your own library, without AI |
| Reminders (Pro) | 🟡 while the app is running; on Android also when it is closed. No email |
| Broken links, duplicates (Pro) | ✅ |
| Automatic backups, also to another place (Pro) | ✅ daily. A second folder: Next |
| File uploads | ✅ stored on your computer, with no limit |
| Import from other services | ✅ the common ones. More: Next |
| Sync between devices | ✅ through a folder you share |
| Public pages, RSS | 🟡 files you upload yourself. No hosted page or embed |
| Collaboration on shared collections | ❌ |
| Mobile apps | 🟡 [Android](docs/android.md). No iPhone app |
| Web app | ❌ |
| Safari extension | ❌ |
| Public API and integrations | 🟡 local [API](docs/api.md) on your computer. No hosted integrations |
| Ten interface languages | ❌ English only |

## Next
- **Highlights inside PDF and EPUB files**, with a built-in viewer.
- **Android app**: updates from inside the app.
- **Extension**: a side panel, and saving with one click.
- **Translations** of the interface.
- **Extension in the stores**: Chrome Web Store and Firefox Add-ons.
- **Code signing** for Windows and macOS builds.

## Later
- **Local search by meaning**, if it can run well without sending data anywhere.
- **Video transcripts** in search.
- **A compact density setting.**
- **Safari extension and iPhone app.** Both need a Mac and a paid Apple account.

## Needs a server
A web app, hosted public pages and collaboration would need a server that someone
runs. Leaflet works without one today.
