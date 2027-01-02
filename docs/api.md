# Scripts and AI assistants

Leaflet 0.7.0 and later can be used by scripts and by AI assistants on the same
computer. Leaflet has to be running, and nothing is reachable from the network:
the server listens on `127.0.0.1` only.

## Create an access token

1. Open **Settings → Scripts and AI assistants → Create access token**.
2. Give it a name. Tick **Allow it to add, change and trash bookmarks** only if
   it needs that; otherwise the token is read-only.
3. Copy the token. It is shown once. **Revoke** it in the same place at any time.

**Allow the browser extension to connect** has to be on, because both use the
same local server. The port is 47615, or 47616 or 47617 if that one is taken. The
dialog shows the right address.

Anyone who has the token can use your library from this computer, so keep it like
a password. An AI assistant may send what it reads from your library, including
notes and saved pages, to the company that runs it.

## AI assistants (MCP)

Leaflet speaks the [Model Context Protocol](https://modelcontextprotocol.io) over
HTTP at `http://127.0.0.1:47615/mcp`. For Claude Code, the dialog gives you a
ready command:

```bash
claude mcp add --transport http leaflet http://127.0.0.1:47615/mcp --header "Authorization: Bearer YOUR_TOKEN"
```

Other assistants need support for HTTP servers with a custom `Authorization`
header.

| Tool | What it does | Read-only token |
| --- | --- | --- |
| `search_bookmarks` | Search everything, including saved pages and files | yes |
| `list_bookmarks` | List a collection or the whole library | yes |
| `list_collections` | List collections and tags | yes |
| `get_bookmark` | One bookmark, with its saved text if asked | yes |
| `save_bookmark` | Save a page | no |
| `update_bookmark` | Change the title, note, tags, collection, favorite or reminder | no |
| `update_bookmarks` * | Add or remove tags, move, or favorite up to 500 bookmarks | no |
| `create_collection` | Create a collection | no |
| `update_collection` * | Rename or move a collection, or change its note | no |
| `merge_collections` * | Move everything in one collection into another | no |
| `trash_collection` * | Move a collection and its contents to the trash | no |
| `rename_tag`, `delete_tag` * | Change or remove a tag everywhere | no |
| `add_highlight`, `update_highlight`, `remove_highlight` * | Manage highlights | no |
| `trash_bookmark` | Move a bookmark to the trash | no |

\* From the next release, as are reminders.

Every change can be undone in Leaflet with <kbd>Ctrl</kbd>+<kbd>Z</kbd>.

## HTTP API

Send a `POST` to `/v1/call` with a method and its parameters. Here the token is in
the variable `LEAFLET_TOKEN`:

```bash
curl http://127.0.0.1:47615/v1/call \
  -H "Authorization: Bearer $LEAFLET_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"method": "search", "params": {"query": "tag:violin is:favorite", "limit": 10}}'
```

| Method | Parameters | Read-only token |
| --- | --- | --- |
| `info` | none | yes |
| `search` | `query`, `limit` (up to 200), `offset` | yes |
| `list` | `folderId`, `limit` (up to 200), `offset` | yes |
| `lookup` | `url` | yes |
| `get` | `id`, `text` (true to include the saved text), `offset` | yes |
| `suggest` | `url`, `title` | yes |
| `save` | `url`, or `id` to change one; `title`, `note`, `tags`, `folderId`, `favorite`, `remindAt` | no |
| `saveMany` | `items` (each with `url` and `title`), `collection`, `tags` * | no |
| `updateMany` * | `ids`, `addTags`, `removeTags`, `folderId`, `favorite` | no |
| `createCollection` | `title`, `parentId` | no |
| `updateCollection` * | `id`, `title`, `note`, `parentId` | no |
| `mergeCollections` * | `id`, `intoId` | no |
| `removeCollection` * | `id` (moves it to the trash) | no |
| `renameTag` * | `tag`, `to` | no |
| `deleteTag` * | `tag` | no |
| `highlight` | `url` or `id`, `text`, `color`, `note` | no |
| `updateHighlight` | `id`, `highlightId`, `color`, `note` | no |
| `removeHighlight` | `id`, `highlightId` | no |
| `remove` | `id` (moves it to the trash) | no |

`query` takes the same filters as the search box. Times are in seconds since 1970. From the next release, `remindAt` also
takes a local time such as `2026-01-31T09:00`. Methods marked * need it too.
Text comes in parts of 50,000 characters; use `offset` and `textLength` to get the
rest.

Errors come back as `{"error": "…"}` with status 400 (bad request), 401 (unknown
token), 403 (read-only token, or a request from a web page) or 504 (Leaflet did
not answer in time).
