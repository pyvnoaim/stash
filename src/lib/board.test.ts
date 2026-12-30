// npm test — a folder's canvas: cards never lie on each other, wherever one is dropped, and never all out of sight
import assert from 'node:assert/strict'
import { bound, depth, fit, GAP, HEAD, lay, push, snap, whole, zoom, type Box, type Dir } from './board.ts'

let seed = 7
const rnd = () => (seed = seed * 16807 % 2147483647) / 2147483647
const close = (a: Box, b: Box) => depth(a, b) > -(GAP - 1.5) 
const clash = (bs: Box[]) => bs.some((a, i) => bs.slice(i + 1).some((b) => close(a, b)))

const five = [240, 180, 128, 128, 106].map((h, i) => ({ id: 'n' + i, h }))
const auto = lay(five)
assert.deepEqual(auto.map((b) => [b.x, b.y]), [[0, 0], [324, 0], [648, 0], [648, 152], [324, 204]])

// a card a little off is pulled into line; far from all, onto the dots
assert.deepEqual(((b) => [b.x, b.y])(snap({ id: 'm', x: 345, y: 210, w: 300, h: 106 }, auto.slice(0, 4), 64, true)), [324, 204])
assert.deepEqual(((b) => [b.x, b.y])(snap({ id: 'm', x: 3001, y: 3001, w: 300, h: 106 }, auto, 64, true)), [3000, 3000])

for (let n = 0; n < 3000; n++) {
  const cards = Array.from({ length: 2 + Math.floor(rnd() * 8) }, (_, i) => ({ id: 'c' + i, h: 60 + Math.round(rnd() * 300) }))
  // saved places from another device, where the cards may have been lower: drawn without one on another
  const at = Object.fromEntries(cards.filter(() => rnd() < 0.7).map((c) => [c.id, [Math.round(rnd() * 1200), Math.round(rnd() * 900), 200 + Math.round(rnd() * 300)] as [number, number, number]]))
  const all = lay(cards, at)
  assert.ok(!clash(all), 'laid on each other')
  const [me, ...others] = all
  const land = snap({ ...me, x: rnd() * 1300 - 100, y: rnd() * 900 - 100 }, others, 64, true)
  const was = Object.fromEntries(others.filter(() => rnd() < 0.5).map((o) => [o.id, 'lrud'[Math.floor(rnd() * 4)] as Dir]))
  const { to } = push(land, others, was)
  assert.ok(!clash([land, ...others.map((o) => to.get(o.id) ?? o)]), 'dropped on each other')
  // however far it is pushed, some of it stays in the window
  const v = bound({ x: rnd() * 1e5 - 5e4, y: rnd() * 1e5 - 5e4, k: 0.25 + rnd() * 1.75 }, all, 1000, 800)
  const l = Math.min(...all.map((b) => b.x)) * v.k + v.x, r = Math.max(...all.map((b) => b.x + b.w)) * v.k + v.x
  assert.ok(l < 1000 && r > 0)
  const out = zoom(v, all, 1000, 800, 0.01, 500, 400, 1)
  assert.ok(out.k >= Math.min(0.25, v.k) && out.k >= Math.min(0.7, whole(all, 1000, 800) * 0.9) - 1e-9)
}
// dragged over a card it steps aside, not along in front
assert.equal(push({ id: 'm', x: 60, y: 20, w: 300, h: 100 }, [{ id: 'a', x: 200, y: 0, w: 300, h: 100 }], {}, { ids: ['a'], not: 'r' }).dirs.a, 'u')
assert.equal(push({ id: 'm', x: 60, y: 20, w: 300, h: 100 }, [{ id: 'a', x: 200, y: 0, w: 300, h: 100 }], {}, { ids: [], not: 'r' }).to.size, 0)
const v = fit(auto, 1040, 804)
assert.equal(v.k, 1)
assert.ok(v.y >= HEAD)
