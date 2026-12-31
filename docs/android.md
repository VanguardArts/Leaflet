# Leaflet on Android

> The Android app is in development and not in a release yet. You can
> [build it yourself](../CONTRIBUTING.md#android).

It needs Android 7 or later and works on its own or together with Leaflet on your
computers.

## Saving links

In any app, open the **Share** menu and choose **Save to Leaflet**. Leaflet opens,
saves the link and looks up its title and picture. You can also press **＋**.

## Finding your way

- Tap a bookmark to open it. Hold it, or press **⋮**, for everything else.
- **☰** opens your collections, tags, favorites and saved searches.
- In the reader, hold a word to select text, then pick a highlight color.
- Turn a phone sideways, or use a tablet, to see the sidebar next to the list.

## Syncing with a computer

Leaflet has no server. It reads and writes one folder, and another app keeps that
folder the same on your devices.

1. On the computer, choose a folder in **Settings → Sync between devices**. This
   needs Leaflet 0.6.0 or later.
2. Share that folder with your phone, using a tool that keeps a **real folder** on
   the phone, such as [Syncthing](https://syncthing.net).
3. On the phone, open **⋮ → Settings → Sync between devices** and pick the same
   folder.

Leaflet syncs when you open it, when you leave it and while it is on screen. It
does not sync in the background. Changes made on two devices are merged field by
field.

Apps that only list their files online, such as Google Drive, may not offer their
folders to other apps, or only slowly. Leaflet has not been tested with them.

## Reminders

Android asks once whether Leaflet may show notifications. Reminders appear when
Leaflet is closed, and after the phone restarts.

## What is different from the desktop app

- No browser extension, script access or linked `bookmarks.html` file.
- Pages behind a login can't be copied on the phone. Save them with the browser
  extension on a computer, and the copy arrives through sync.
- Updates are not installed by Leaflet. **Check for updates** tells you when there
  is a new version and links to it.

## Your data

The library is in Leaflet's private storage on the phone. **Uninstalling Leaflet
deletes it**, so export it or turn on sync first (**⋮ → Export**). The shared
folder stays.
