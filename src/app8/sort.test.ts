/* Where a dragged folder can go: each place, once stored, has to be the list that was shown while dragging. */
import assert from 'node:assert/strict'
import { test } from 'node:test'

const g = globalThis as unknown as Record<string, unknown>
g.window = globalThis
g.localStorage = { getItem: () => null, setItem() {}, removeItem() {} }
g.__BUILD__ = 'test'
g.addEventListener = () => {}
g.document = { addEventListener() {}, visibilityState: 'hidden' }
for (const k of ['setInterval', 'setTimeout'] as const) { const real = globalThis[k]; g[k] = (...a: Parameters<typeof setTimeout>) => { const t = real(...a) as unknown as { unref?: () => void }; t.unref?.(); return t } }

const store = await import('./store.ts'), { places, stand } = await import('./sort.ts')
const names: [string, string | null][] = [['a', null], ['work', null], ['w1', 'work'], ['w2', 'work'], ['home', null], ['h1', 'home'], ['b', null], ['c', null]]
const folders = names.map(([id, parent], order) => ({ id, name: id, parent, order }))
const list = () => { const fs = store.getState().doc.folders; return store.foldersIn(fs, null).flatMap((t) => { const k = store.foldersIn(fs, t.id); return [{ id: t.id, child: false, head: k.length > 0 }, ...k.map((f) => ({ id: f.id, child: true, head: false }))] }) }
const put = () => store.importDoc({ ...store.getState().doc, folders: structuredClone(folders) } as Parameters<typeof store.importDoc>[0])

test('a folder lands where it was shown', () => {
  put()
  const start = list(), key = (l: typeof start) => l.map((r) => (r.child ? '>' : '') + r.id).join(' ')
  assert.equal(key(start), 'a work >w1 >w2 home >h1 b c')
  let n = 0
  for (const { id } of start) {
    const all = places(start, id)
    assert.equal(all.filter((p) => !p.goal).length, 1, `${id}: one place is where it is`)
    for (const p of all) {
      put()
      if (p.goal) store.placeFolder(id, p.goal.target, p.goal.at)
      assert.equal(key(list()), key(p.rows), `${id} ${JSON.stringify(p.goal)}`); n++
    }
  }
  assert.ok(n > 50)
  assert.deepEqual(places(start, 'work').map((p) => p.rows.map((r) => r.id).indexOf('work')).sort(), [0, 1, 3, 4, 5], 'a heading goes between groups and takes its folders along')
})
test('a group and what follows it have a gap above', () => {
  put()
  assert.deepEqual([...stand(list()).values()], [0, 38, 68, 98, 136, 166, 204, 234])
})
