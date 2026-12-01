// npm test — the Graph page's layout: stable, inside its space, and folders read as groups
import assert from 'node:assert/strict'
import { layoutGraph } from './graph.ts'

const groups = [{ id: 'a', parent: null }, { id: 'b', parent: null }, { id: 'c', parent: null }, { id: 'a1', parent: 'a' }]
const nodes = Array.from({ length: 40 }, (_, i) => ({ id: 'n' + i, group: groups[i % 4].id }))
const edges: [number, number][] = [[0, 4], [4, 8], [1, 5], [2, 6], [3, 7], [0, 1], [8, 12]]

const one = layoutGraph(nodes, edges, groups)
const two = layoutGraph(nodes, edges, groups)
assert.deepEqual(one, two, 'the same notes land in the same places')
for (const p of one.pos) assert.ok(p.x >= 40 && p.x <= one.w - 40 && p.y >= 40 && p.y <= one.h - 40, 'every note inside the space')

// notes in one folder sit closer to each other than to notes in another
const dist = (i: number, j: number) => Math.hypot(one.pos[i].x - one.pos[j].x, one.pos[i].y - one.pos[j].y)
let same = 0, other = 0, ns = 0, no = 0
for (let i = 0; i < nodes.length; i++) for (let j = i + 1; j < nodes.length; j++) {
  if (nodes[i].group === nodes[j].group) { same += dist(i, j); ns++ } else { other += dist(i, j); no++ }
}
assert.ok(same / ns < (other / no) * 0.7, `folders gather: ${Math.round(same / ns)} vs ${Math.round(other / no)}`)

// a sub-folder sits nearer its parent than the other folders do
const c = one.centre
const d = (x: string, y: string) => Math.hypot(c.get(x)!.x - c.get(y)!.x, c.get(x)!.y - c.get(y)!.y)
assert.ok(d('a1', 'a') < d('a1', 'b') && d('a1', 'a') < d('a1', 'c'))

// an empty graph and a single note do not break
assert.equal(layoutGraph([], [], []).pos.length, 0)
assert.equal(layoutGraph([{ id: 'x', group: 'none' }], [], [{ id: 'none', parent: null }]).pos.length, 1)
