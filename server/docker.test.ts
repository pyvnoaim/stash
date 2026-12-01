// npm test — the Dockerfile ships every server file the server actually is. The COPY line names
// files one by one, so a new module runs fine from the repo and then crashes the container on
// import — the app's tab says "offline" and nothing in CI had said a word. This does.
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'

const dockerfile = readFileSync(new URL('../Dockerfile', import.meta.url), 'utf8')
const shipped = dockerfile.match(/^COPY (server\/\S+(?: server\/\S+)*) \.\/server\/$/m)?.[1]?.split(' ') ?? []
const here = readdirSync(new URL('.', import.meta.url))
  .filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts'))
  .map((f) => `server/${f}`)

for (const f of here) assert.ok(shipped.includes(f), `${f} is not in the Dockerfile's COPY line — the container would crash on import`)

// and the other way, which is the worse failure: COPY of a file that is not there does not warn,
// it fails the build — so a module deleted from the repo and left on this line stops the deploy
// dead, and the running container is whatever shipped last.
for (const f of shipped) assert.ok(here.includes(f), `${f} is in the Dockerfile's COPY line but not in server/ — docker build would fail`)

/* And what those files reach for outside server/: the app's own modules the MCP route runs. Walked
   from the shipped server files through every relative import, so a new import in core.ts that is
   not copied fails here rather than at the container's boot. */
import { dirname, relative, resolve } from 'node:path'
const root = resolve(new URL('..', import.meta.url).pathname)
const libs = dockerfile.match(/^COPY (src\/lib\/\S+(?: src\/lib\/\S+)*) \.\/src\/lib\/$/m)?.[1]?.split(' ') ?? []
const seen = new Set<string>()
const walk = (file: string) => {
  if (seen.has(file)) return
  seen.add(file)
  const text = readFileSync(resolve(root, file), 'utf8')
  // every specifier: `from '…'`, `import('…')` and a bare `import '…'`, either quote
  for (const [, spec] of text.matchAll(/(?:\bfrom|\bimport\(?)\s*['"]([^'"]+)['"]/g)) {
    if (spec.startsWith('node:')) continue
    // no node_modules ride into the image, so a package reached from a shipped file is a boot crash
    assert.ok(spec.startsWith('.'), `${file} imports the package ${spec}, which the image does not have`)
    walk(relative(root, resolve(root, dirname(file), spec)))
  }
}
shipped.forEach(walk)
for (const f of seen) {
  if (f.startsWith('server/')) continue
  assert.ok(libs.includes(f), `${f} is imported by the server but not copied into the image`)
}
for (const f of libs) assert.ok(seen.has(f), `${f} is copied into the image but nothing on the server imports it`)

/* public/ is copied by name too, split in two: the icons go into the web build, the Mac app's
   release files straight into the image. A file added to public/ and named in neither would be
   missing from the site without a word, so every one of them has to be on one of the two lines. */
{
  const named = [...dockerfile.matchAll(/^COPY ((?:public\/\S+ ?)+) \.\/(?:public|dist)\/$/gm)].flatMap((m) => m[1].trim().split(' '))
  for (const f of readdirSync(new URL('../public', import.meta.url))) {
    assert.ok(named.includes(`public/${f}`), `public/${f} is in neither of the Dockerfile's public/ COPY lines — it would be missing from the site`)
  }
}
