# Leaflet on Android

Leaflet for Android works on its own or together with Leaflet on your computers.

## Installing

1. On the phone, download `Leaflet_…_android-arm64.apk` from
   [Releases](https://github.com/VanguardArts/Leaflet/releases/latest). It needs
   Android 7 or later and a 64-bit ARM processor, which nearly all recent phones
   have.
2. Open it. Android asks you to allow installs from the app you downloaded it with.

### Updating

Leaflet downloads and installs new versions itself. Your library stays. Choose how
in **⋮ → Settings → Updates**:

- **Manual** (default): press **Check for updates**, then **Download and install**.
- **Automatic**: Leaflet looks for a new version while it is open, downloads it over
  Wi-Fi, and installs it when the phone has not been used for a while. On mobile
  data, and before Android 12, it shows a button instead.

Android asks once to allow installs from Leaflet, and may ask you to confirm an
update. Leaflet closes while it is replaced. If it may show
notifications, one tells you when it is done. Version 0.8.0 can't do this yet:
install a newer version over it by hand once.

It is not on Google Play. For other processors, you can
[build it yourself](../CONTRIBUTING.md#android).

## Saving links

In any app, open the **Share** menu and choose **Save to Leaflet**. Leaflet opens,
saves the link and looks up its title and picture. You can also press **＋**.

From the next release you can share **images, PDFs and other files** the same way, one
or several at a time. Leaflet keeps its own copy.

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

This is the first release of the Android app. Syncing was tested by copying the
folder between a computer and an emulated phone, not through Syncthing itself, so
keep a backup at first.

## Reminders

Android asks once whether Leaflet may show notifications. Reminders appear when
Leaflet is closed, and after the phone restarts.

## What is different from the desktop app

- No browser extension, script access or linked `bookmarks.html` file.
- Pages behind a login can't be copied on the phone. Save them with the browser
  extension on a computer, and the copy arrives through sync.

## Your data

The library is in Leaflet's private storage on the phone. **Uninstalling Leaflet
deletes it**, so export it or turn on sync first (**⋮ → Export**). The shared
folder stays.
