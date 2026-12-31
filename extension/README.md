# Leaflet browser extension

Save pages, links and highlights to the [Leaflet](../README.md) app on the same
computer. It needs Leaflet 0.6.0 or later.

## Install

The extension is not in the browser stores yet. Download the file for your
browser from [Releases](https://github.com/VanguardArts/Leaflet/releases/latest).

### Chrome, Edge, Brave, Vivaldi, Opera

1. Unzip `Leaflet_…_chrome-extension.zip` into a folder you will keep.
2. Open `chrome://extensions` and turn on **Developer mode**.
3. Choose **Load unpacked** and select the folder.

To update, replace the folder's contents and press the reload button on the
extension's card.

### Firefox 140 or later

Firefox installs an extension permanently only if Mozilla has signed it, and this
one isn't signed yet. Until then:

- **To try it:** open `about:debugging#/runtime/this-firefox`, choose **Load
  Temporary Add-on**, and select `Leaflet_…_firefox-extension.zip`. Firefox
  removes it when you close the browser.
- **To keep it:** in Firefox Developer Edition or ESR, set
  `xpinstall.signatures.required` to `false` in `about:config`, then install the
  zip from `about:addons` → gear → **Install Add-on From File**.

## Connect

Open Leaflet, then choose **Connect to Leaflet** on the page the extension opens.
Both show the same six-digit code. Allow the connection in Leaflet if they match.

## Use

| Action | How |
| --- | --- |
| Save with a collection, tags and a note | Toolbar button or <kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>L</kbd> |
| Save at once | <kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>S</kbd>, or right-click the page |
| Save a link | Right-click it |
| Highlight selected text | <kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>H</kbd>, or right-click it |
| Search your bookmarks | Type `leaf` and a space in the address bar |
| Save all tabs | Toolbar button → **Save all tabs in this window** |
| Import this browser's bookmarks | Extension settings |

You can change the shortcuts in your browser's extension settings.

## Privacy

- The extension contacts only `127.0.0.1`, which is your own computer.
- It reads a page only when you save or highlight it. Reading pages as you browse,
  to show your highlights again, is off until you turn it on.
- Saving a page sends its content to Leaflet, which keeps a readable copy. To
  save only the link, turn off **Save a readable copy of new bookmarks** in
  Leaflet's settings. With **Also keep an exact copy** on, the page's layout is
  sent too; hidden fields, passwords and typed text are left out.

## Build

```bash
npm install
npm run extension
```

The results are in `extension/dist/`.
