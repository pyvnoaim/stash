# Stash

A personal tool for one person: the owner, on their own server (stash.pyvno.xyz) and their own
Macs. Build for that. No onboarding for other users, no self-hosting guidance for anyone else, no
notarization or App Store concerns.

- Web app: React + Vite + CodeMirror in `src/app8/`, plain CSS on tokens (`src/app8/app.css`); the
  document's shape and the Stash 7 conversion in `src/lib/notes.ts`. Sync server and MCP in `server/`
  (`sync8.ts` the records, `mcp8.ts` Claude's tools).
- Bot: `bot/rider.py`, one paper trading bot (with a whale score and the owner's own paper trades), Python's standard library only. Same image as the site, its own container (`bot` in
  compose), so a push restarts it too; it picks its trades up from `rider.db`. Its rules are frozen: a change is a new bot. The page's buttons reach it as files in `/bot/asks`, so the site needs that volume writable.
- Mac app: `macos/Stash.swift`, a WKWebView around the live site, plus a menu bar, file and save
  panels, the local Clipboard, Writing (an English check in any app, by Accessibility and Claude through the
  signed-in `claude` command, or Apple's on-device model where that is missing), and self-update. The page's half is `src/app8/mac.ts`.
- How it should look and read: **`DESIGN.md`**. Follow it for any UI or copy change.

Checks before any push: `npm run lint`, `npm run typecheck`, `npm test`, `npm run build`.
The Docker build runs lint and tests again (and tsc inside the build), so a red test on GitHub
stops the deploy and the running container stays on the last good image.

## Bump the version on every push

`main` is what deploys. A push to `origin/main` runs `.github/workflows/deploy.yml`: GitHub builds
the image, pushes it to `ghcr.io/pyvnoaim/stash` (`:latest` and `:sha-<short>`), then calls the
Dokploy deploy webhook (repo secret `DOKPLOY_WEBHOOK`), and Dokploy pulls `:latest` and restarts.
The VPS never builds. So every push is a release, and the version has to move with it. A rollback
is pointing the image in Dokploy (stash > General > Raw) at an older `:sha-…` tag and deploying.

Before committing, bump `package.json`:

```sh
npm version patch --no-git-tag-version
```

Then stage `package.json` and `package-lock.json` with the rest of the change, so one commit
carries both the work and the version it shipped as. `--no-git-tag-version` matters: plain
`npm version patch` makes its own commit and tag, which splits the bump away from the change it
describes.

Which part to move:

- **patch** — fixes, refactors, copy, styling. The default; use it unless there's a reason not to.
- **minor** — a new feature someone would notice.
- **major** — a breaking change to the sync API, the stored document shape, or the server routes.

### Why it matters

The version is the only way to tell what a deployment is actually running. `vite.config.ts` reads
it out of `package.json` into `__BUILD__`, which the top of Settings shows, and into `/version.json`.
The app reads no commit sha (only the image tag has one), so leave the version alone and two
different builds both claim to be the same one.

That also makes it the way to check a deploy landed: `curl -s https://stash.pyvno.xyz/version.json`
is what the server is serving. If the workflow went green but it still names the old version,
Dokploy did not pull the new image. The top of Settings can lag behind it: it shows the build that tab
is running until it is reloaded.

## Don't commit lockfile churn

`npm` rewrites `package-lock.json` when the local npm is a different version from the one that
generated it — dropping `libc` platform fields and optional native deps. `Dockerfile` runs
`npm ci` on `node:24-alpine` (musl), which needs exactly that metadata to resolve the right
binaries. If `package-lock.json` shows up modified and you didn't change a dependency, it has to be
reverted. Claude's permission rules block that command, so ask the user to run it:

```sh
! git checkout -- package-lock.json
```

The version-field change from `npm version` is the one legitimate exception.

## The Mac app ships as `public/Stash.zip`

The site's "Get the Mac app" serves `public/Stash.zip`, and installed apps update themselves from it
(`update()` in `macos/Stash.swift`), so a new zip is a release to every Mac the app is on. The
Docker build is Linux and cannot compile Swift, so `macos/build.sh` builds it here and writes three
files to commit together: the zip, `Stash.zip.sig`, and `mac.json`. Any change to `macos/` means
bumping the version first, then rerunning `macos/build.sh` — the zip carries the version, and an
app only updates when `mac.json` names a newer one.

Writing's logic (when a hint shows and goes, where its underlines stand, the prompts) sits in `Stash.swift` between the
"writing core" marks, and `macos/check.sh` runs it without the app (the Clipboard's rules too, between "clipboard core" marks); `macos/check.sh --model` also
scores the prompt on sentences with known answers. Run both after touching it, and add a sentence
to `macos/check.swift` for every wrong hint found.

The app itself is signed with the self-signed "Stash Local Signing" certificate (login keychain, a copy
at `~/.config/stash/signing.p12`), pinned by its SHA-1 in `build.sh`, which refuses to build without it:
macOS ties the Accessibility permission Writing needs to that certificate, so an ad-hoc or differently
signed build makes every Mac switch it on again.

The update signature is made with `~/.config/stash/mac-update.key`, which is not in the repo. Installed apps
accept only zips signed with it, and only a newer version than they run. Lose the key and
`sign.swift` makes a new one, and each Mac's app has to be replaced by hand once, because it
still trusts the old key.
