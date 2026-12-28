# Builds the app and serves it next to the sync endpoint, so the VPS runs one container.
#
# Layers go from what changes least to what changes most, and each step copies only what it reads,
# so a commit reruns only what it touched: a README or a Mac release reruns nothing in the build
# stage, a server change reuses the web build, and only a lockfile change reinstalls dependencies.

FROM node:24-alpine AS build
WORKDIR /app

# 1. Dependencies: only when the lockfile moves.
COPY package.json package-lock.json ./
RUN npm ci

# 2. The web app: only when its sources, its config or its icons move. The Mac app's zip, signature
#    and mac.json stay out of it (they change on their own schedule) and go straight into the
#    final image below.
COPY index.html vite.config.ts tsconfig.json tsconfig.app.json tsconfig.node.json ./
COPY public/favicon.svg public/apple-touch-icon.png public/icon-192.png public/icon-512.png ./public/
COPY src ./src
RUN npm run build

# 3. The checks CLAUDE.md asks for before a push, here as well: a push to main deploys, and this is
#    the one place GitHub runs anything before it does. A failing test stops the image, so the
#    running container stays whatever shipped last. After the build, so a change to the server alone
#    reuses it, and so the service-worker test reads the real build. (tsc runs inside the build.)
COPY .oxlintrc.json .gitignore Dockerfile ./
COPY scripts ./scripts
COPY server ./server
COPY bot ./bot
# python3 for the bot's own tests
RUN apk add --no-cache python3 && npm run lint && npm test

FROM node:24-alpine
WORKDIR /app
# The database is the only thing this process writes, and it does not need to be root to do it.
# Docker stamps a freshly created named volume with the ownership the image has on that path, so
# /data belongs to node from the first `up`. An existing volume keeps whatever it already had —
# see compose.yml for the one-time chown. The app itself stays root-owned and read-only to node.
# /bot is the paper bot's: the same image runs it as a second container (bot/rider.py), which needs python3.
RUN apk add --no-cache python3 && mkdir -p /data /bot && chown node:node /data /bot
ENV NODE_ENV=production BOT_DIR=/bot STASH_DB=/data/stash.db STASH_ROOT=/app/dist PORT=8787
EXPOSE 8787
# What the server shares with the app: the document's shape, the Stash 7 conversion and the merge.
# None of it imports a package, so no node_modules ride into the image.
COPY src/lib/core.ts src/lib/parse.ts src/lib/ink.ts src/lib/notes.ts src/lib/format.ts src/lib/merge.ts ./src/lib/
# The Mac app's release: only a Mac release changes these.
COPY public/Stash.zip public/Stash.zip.sig public/mac.json ./dist/
COPY server/index.ts server/blob.ts server/mcp.ts server/mcp8.ts server/sync8.ts ./server/
COPY bot/rider.py ./bot/
# Last, since nearly every release changes it. Copying from the build stage also makes this image
# wait for that stage's lint and tests.
COPY --from=build /app/dist ./dist
USER node
CMD ["node", "--disable-warning=ExperimentalWarning", "server/index.ts"]
