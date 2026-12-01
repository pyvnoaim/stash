<div align="center">

<img src="public/icon-192.png" width="96" alt="">

# Stash

**Notes, fast: search, write, done. Built for one person.**

[stash.pyvno.xyz](https://stash.pyvno.xyz) · React · TypeScript · CodeMirror · Node + SQLite · Swift

</div>

---

One screen: a search field across the top, the note list, and the open note beside it. Type to
find a note, or type a title that does not exist yet and press Enter to make one. Notes are
markdown, styled as you type. Everything works offline and syncs to your own server.

- **Search or create**: `⌘F` jumps to the field from anywhere; ↑↓ and Enter open a note
- **Notes**: markdown with `- [ ]` checkboxes, `#tags`, `[[links]]` and pasted pictures; a row under the title for date, folder and tags
- **Tasks**: every open checkbox from every note, by day; `@friday` after one dates it
- **Folders and tags**: a sidebar tree; drag a note onto a folder to move it
- **Subscriptions**: what goes out and comes in each month, edited in place
- **Clipboard** (Mac app): what you copy on this Mac, kept on this Mac only
- **From Claude**: an MCP server Claude Code signs into with a revocable key
- **Mac app**: a native window around the site, with the sidebar material behind it, that updates itself

## Run it

```sh
npm install
npm run server   # the sync server on :8787, database in STASH_DB
npm run dev      # the app on :5173, /api proxied to the server
```

An account: `node server/index.ts passwd <name>` (the password on stdin).

`macos/build.sh --install` builds **Stash.app** and copies it to `/Applications`; it needs only the
Xcode command line tools. It also writes `public/Stash.zip`, which installed apps update from.
`defaults write xyz.pyvno.stash url http://localhost:5173` points the app at a dev server.

| | |
| --- | --- |
| `npm run dev` | the app, with hot reload |
| `npm run build` | typecheck and production build to `dist/` |
| `npm test` | plain `assert` scripts: the Stash 7 → 8 conversion, the line merge and sync store, the server, Claude's tools against a real server, the picture sniffer |
| `npm run lint` | oxlint |

## How it is put together

- **The app** is `src/app8/`: `app.tsx` (the screen), `editor.tsx` (CodeMirror), `store.ts`
  (the document on this device), `sync.ts`, `mac.ts` (the Mac app's half). How it looks: `DESIGN.md`.
- **The document** is notes, folders and subscriptions (`src/lib/notes.ts`). Each is a record
  of its own on the server; a device sends only what changed, and two devices' edits to one note
  are merged field by field, the text line by line (`src/lib/merge.ts`, `server/sync8.ts`). The
  server keeps thirty versions of each record.
- **From Stash 7**: an account's old document converts itself on its first sign-in to 8, and is
  read-only from then on. `scripts/migrate.ts` runs the same conversion on a backup file.
- **Claude**: `server/mcp.ts` and `server/mcp8.ts`, hosted at `/mcp`. Make a key in Settings → Claude
  and run the command it shows.

## Backups

Settings → Data exports and imports the whole document as JSON (a Stash 7 backup is converted on
the way in). The server copies its database once a day to `/data/backup-YYYY-MM-DD.db`, seven kept;
with `STASH_BACKUP_KEY` set (32 bytes, hex or base64) they are sealed with AES-256-GCM as `.db.enc`,
and `node server/index.ts unseal <file>` opens one. Keep the key in your password manager: a sealed
backup cannot be opened without it.

## Hosting it

A push to `main` is a release: GitHub builds the image, pushes it to `ghcr.io/pyvnoaim/stash`, and
Dokploy pulls it and restarts (see CLAUDE.md). The container expects a TLS proxy in front (the
session cookie is `Secure`, and the app is a PWA). Docker's healthcheck asks `/healthz`. The account,
on a fresh volume or a forgotten password:

```sh
docker exec -it <the stash container> node server/index.ts passwd leon   # a reset signs every device out
```

## License

All rights reserved, see [LICENSE](LICENSE). Every dependency keeps its own licence.
