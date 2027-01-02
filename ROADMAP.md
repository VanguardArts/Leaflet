# Leaflet roadmap

Leaflet aims to replace Raindrop.io for people who want their bookmarks on their
own computer. This page says what is still missing, so you can judge whether it
replaces Raindrop for you.

## Compared with Raindrop.io (January 2027)

This includes what is finished for the next release. The
[changelog](CHANGELOG.md) lists it under "Unreleased".

✅ has it · 🟡 partly · ❌ missing.

| Raindrop feature | Leaflet |
| --- | --- |
| Collections, tags, formatted notes, favorites, four layouts, bulk editing | ✅ |
| A layout and visible details for each collection, merging collections | ✅ |
| Reader with a choice of font, size and colors | ✅ |
| Search operators, "any of these" searches, filters with counts | ✅ |
| Browser extension, keyboard shortcuts, address bar search | ✅ Chromium and Firefox (signed by Mozilla), in four languages. Not in the stores yet |
| Highlights with notes (notes: Pro) | ✅ on web pages, saved copies, PDF and EPUB files |
| Permanent copies of pages (Pro) | ✅ readable and exact copies |
| Search inside pages (Pro) | 🟡 pages with a saved copy, PDF, EPUB and office files. Video transcripts when open on the page |
| Search by meaning (Pro) | ❌ |
| AI assistant (Pro) | 🟡 assistants you connect yourself, over MCP. They can search and edit |
| Tag and collection suggestions (Pro) | ✅ from your own library, without AI |
| Reminders (Pro) | 🟡 while the app is running; on Android also when it is closed. No email |
| Broken links with automatic checks, duplicates (Pro) | ✅ |
| Automatic backups, also to another place (Pro) | ✅ daily, also to a second folder |
| File uploads | ✅ stored on your computer, with no limit |
| Import from other services | ✅ |
| Sync between devices | ✅ through a folder you share |
| Public pages, RSS | 🟡 files you upload yourself. No hosted page or embed |
| Collaboration on shared collections | ❌ |
| Mobile apps | 🟡 [Android](docs/android.md). No iPhone app |
| Web app | ❌ |
| Safari extension | ❌ |
| Public API and integrations | 🟡 local [API](docs/api.md) on your computer. No hosted integrations |
| Ten interface languages | 🟡 English, German, Spanish and French |

## Next
- **Extension on Firefox Add-ons**, so it can be found and installed from there.
  Mozilla is reviewing it.

## Later
- **Local search by meaning**, if it can run well without sending data anywhere.
- **More languages.** See [CONTRIBUTING.md](CONTRIBUTING.md#translations).
- **More icons for collections**, with a search. Today a collection takes an emoji.

## Not planned
Leaflet is free and has no budget, so these are left out:

- **iPhone app and Safari extension**, which need a paid Apple account.
- **A web app, hosted public pages and collaboration**, which need a server that
  someone runs. Leaflet works without one.
- **The Chrome Web Store and code signing** for Windows and macOS, which charge fees.
