# Leaflet browser extension

Save pages, links and highlights to the [Leaflet](../README.md) app on the same
computer. It needs Leaflet 0.6.0 or later.

## Install

Download the file for your browser from
[Releases](https://github.com/VanguardArts/Leaflet/releases/latest). The extension
is not listed in the browser stores yet.

### Chrome, Edge, Brave, Vivaldi, Opera

1. Unzip `Leaflet_…_chrome-extension.zip` into a folder you will keep.
2. Open `chrome://extensions` and turn on **Developer mode**.
3. Choose **Load unpacked** and select the folder.

To update, replace the folder's contents and press the reload button on the
extension's card.

### Firefox 140 or later

1. Download `Leaflet_…_firefox-extension.xpi` from Leaflet 0.8.0 or later. Mozilla
   has signed it. The `.zip` of earlier releases is unsigned, so Firefox says it
   could not be verified.
2. Open `about:addons`, press the gear and choose **Install Add-on From File**.
3. Select the file and confirm.

Firefox lists the data the extension handles: browsing activity, website content
and search terms. Mozilla asks for this because Leaflet is a separate program from
the browser. The data goes to Leaflet on your computer and nowhere else.

New versions install by themselves, unless you turned off add-on updates.

Leaflet 0.10.0 comes with version 0.8.0 of the extension for Firefox. The side panel,
saving with one click, video transcripts, choosing tabs, reminders and other languages
follow when Mozilla has reviewed the next version. Chrome and the others have them now.

## Connect

Open Leaflet, then choose **Connect to Leaflet** on the page the extension opens.
Both show the same six-digit code. Allow the connection in Leaflet if they match.

## Use

| Action | How |
| --- | --- |
| Save with a collection, tags and a note | Toolbar button or <kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>L</kbd> |
| Save at once | <kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>S</kbd>, or right-click the page |
| Save with one click | Turn on **Save with one click** in the extension settings |
| Save a link | Right-click it |
| Highlight selected text | <kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>H</kbd>, or right-click it |
| Search your bookmarks | Type `leaf` and a space in the address bar |
| Keep Leaflet open beside the page | Side panel: <kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>B</kbd>, or right-click the toolbar button |
| Keep what is said in a video | Open its transcript on YouTube before you save |
| Save open tabs | Toolbar button → **Save open tabs**, then choose which (before 0.10.0, it saves them all) |
| Set a reminder | Toolbar button → **Remind me** (since 0.10.0) |
| Import this browser's bookmarks | Extension settings |

The extension follows the language of your browser: English, German, Spanish or French
(since 0.10.0). You can change the shortcuts in your browser's extension settings.

## Privacy

- The extension sends data only to `127.0.0.1`, which is your own computer. Firefox
  itself asks GitHub for new versions.
- It reads a page only when you save or highlight it. Reading pages as you browse,
  to show your highlights again or to save from the side panel, is off until you turn
  it on.
- Saving a page sends its content to Leaflet, which keeps a readable copy. To
  save only the link, turn off **Save a readable copy of new bookmarks** in
  Leaflet's settings. With **Also keep an exact copy** on, the page's layout is
  sent too; hidden fields, passwords and typed text are left out.

## Build

```bash
npm install
npm run extension
```

The results are in `extension/dist/`, one folder for each browser and a zip of
each. This needs Node.js 20 or later, npm and `zip`, on Linux or macOS. The code is
bundled with esbuild but not minified.

Only Mozilla can sign the Firefox version. See
[CONTRIBUTING.md](../CONTRIBUTING.md#signed-files). To try an unsigned build, open
`about:debugging#/runtime/this-firefox`, choose **Load Temporary Add-on** and
select the zip. Firefox removes it when you close the browser.
