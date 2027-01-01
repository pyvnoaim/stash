<div align="center">

<img src="public/icon-192.png" width="96" alt="">

# Stash

**Notes, fast: search, write, done. Built for one person.**

[stash.pyvno.xyz](https://stash.pyvno.xyz) · React · TypeScript · CodeMirror · Node + SQLite · Swift

<picture>
  <source media="(prefers-color-scheme: dark)" srcset=".github/images/dark.png">
  <img src=".github/images/light.png" width="860" alt="Stash: folders in the sidebar, and beside it the notes of one folder as cards on a canvas">
</picture>

</div>

---

One screen: a sidebar with search and your folders, and beside it the open folder as a canvas
with its notes as cards. A click on a card opens the note over it. Notes are markdown, styled as you type. Everything works offline and syncs to your own server.

- **Canvas**: drag the cards where you want them, zoom out to see them all; `todo` and `ideas` come first, and take a new line without being opened
- **New**: `⌘N` makes an empty note in the open folder, the cursor in its title
- **Search**: every note, by words in its title, folder or text, in any order
- **History**: older versions of a note, to read or bring back
- **Notes**: markdown with `- [ ]` checkboxes, `#tags`, `[[links]]` and pasted pictures; `@friday` after a checkbox dates it
- **Folders**: in groups if you like; drag one to sort it, or drop a card on one to move its note. A note without a folder is in the Inbox
- **Today's note**: `⌘D` opens the note titled with today's date, or makes it
- **Subscriptions**: what goes out and comes in each month, edited in place
- **From Claude**: an MCP server Claude Code signs into with a revocable key; it reads, writes and files notes
- **Mac app**: a native window around the site, with the sidebar material behind it, that updates itself. It adds:
  - **Clipboard**: what you copy on this Mac, kept on this Mac only; `⌥⌘V` opens it from any app
  - **Menu bar**: the S shows which Claude Code sessions work or need you, lets you deny or allow what one asks, and takes a quick note from any app
  - **Writing**: checks your English as you type in any app, or on `⌥⌘E`, and keeps your mistakes to practise; set to Quiet it shows nothing while you type
- **Bot**: the owner's paper trading bot (`bot/rider.py`), shown only to the owner's account

## Run it

```sh
npm install
export STASH_DB=stash.db               # git ignores it; without it the server opens /data/stash.db
npm run server                         # the sync server on :8787; the first start makes the database
npm run dev                            # in a second terminal: the app on :5173, /api proxied to the server
```

The account, once the server has started, with the same `STASH_DB`:
`node server/index.ts passwd <name>` (it asks for the password).

`macos/build.sh --install` builds **Stash.app** and copies it to `/Applications`; it needs the
Xcode command line tools and the "Stash Local Signing" certificate (see CLAUDE.md; `STASH_ADHOC=1`
builds without it, for a local try only). It also writes `public/Stash.zip`, its `.sig` and
`mac.json`, which installed apps update from, so commit those only as a release.
`defaults write xyz.pyvno.stash url http://localhost:5173` points the app at a dev server.

| | |
| --- | --- |
| `npm run dev` | the app, with hot reload |
| `npm run build` | typecheck and production build to `dist/` |
| `npm run typecheck` | TypeScript alone |
| `npm test` | plain `assert` scripts: the Stash 7 → 8 conversion, the line merge and sync store, the server, Claude's tools against a real server, what the service worker, the CSP and the Dockerfile let through |
| `npm run lint` | oxlint |
| `macos/check.sh` | the Mac app's Writing logic, without the app |

## How it is put together

- **The app** is `src/app8/`: `app.tsx` (the screen), `editor.tsx` (CodeMirror), `board.tsx` (the canvas), `store.ts`
  (the document on this device), `sync.ts`, `bots.tsx`, `mac.ts` (the page's half of the Mac app).
  How it looks: `DESIGN.md`.
- **The Mac app** is one file, `macos/Stash.swift`: a web view around the live site and what a page
  cannot do itself.
- **The document** is notes, folders and subscriptions (`src/lib/notes.ts`). Each is a record
  of its own on the server; a device sends only what changed, and two devices' edits to one note
  are merged field by field, the text line by line (`src/lib/merge.ts`, `server/sync8.ts`). The
  server keeps thirty versions of each record.
- **From Stash 7**: an account's old document converts itself on its first sign-in to 8, and is
  read-only from then on. `scripts/migrate.ts` runs the same conversion on a backup file.
- **Claude**: `server/mcp.ts` and `server/mcp8.ts`, hosted at `/mcp`. Make a key in Settings → Claude
  and run the command it shows. Five tools: `stash_read`, `stash_capture`, `stash_edit`,
  `stash_folders`, `stash_subs`. They can still star a note into Focus or park it as waiting;
  the app itself no longer shows either.

## Backups

Settings → Data exports and imports the whole document as JSON (a Stash 7 backup is converted on
the way in). The server copies its database once a day to `/data/backup-YYYY-MM-DD.db`, seven kept;
with `STASH_BACKUP_KEY` set (32 bytes, hex or base64) they are sealed with AES-256-GCM as `.db.enc`,
and `node server/index.ts unseal <file>` opens one. Keep the key in your password manager: a sealed
backup cannot be opened without it.

After putting a backup back, open Stash once on every device before writing anything new: each one then sends
up what it has from after the backup. A device that only comes back once the server has caught up cannot tell.

## Hosting it

A push to `main` is a release: GitHub builds the image, pushes it to `ghcr.io/pyvnoaim/stash`, and
Dokploy pulls it and restarts (see CLAUDE.md). The container expects a TLS proxy in front (the
session cookie is `Secure`, and the app is a PWA). Docker's healthcheck asks `/healthz`. The account,
on a fresh volume or a forgotten password:

```sh
docker exec -it <the stash container> node server/index.ts passwd leon   # a reset signs every device out and ends the Claude key
```

What the server reads from its environment, all optional:

| | |
| --- | --- |
| `STASH_DB` | the database file, `/data/stash.db` by default; backups go beside it |
| `STASH_BACKUP_KEY` | seals the backups, see above |
| `STASH_ROOT`, `PORT` | the built app to serve (`dist`), and the port (8787) |
| `STASH_BOT`, `STASH_BOT_USER` | the folder the bot and the site share (`/bot`), and the one account that sees it |
| `TZ` | your clock, for "today" in what Claude writes |

## License

All rights reserved, see [LICENSE](LICENSE). Every dependency keeps its own licence.
