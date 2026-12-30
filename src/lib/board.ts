/** Where a folder's notes lie on its canvas: how a dragged card lines up, what makes way for it, and where a card
 *  goes that was never placed. Only numbers, no page: `src/app8/board.tsx` draws it. */

export interface Box { id: string, x: number, y: number, w: number, h: number }
/** A canvas as shown: `x` and `y` in the window, `k` the zoom. */
export interface Look { x: number, y: number, k: number }
export type Dir = 'l' | 'r' | 'u' | 'd'

/** Between two cards, and the step of the dots. */
export const GAP = 24
export const WIDE = 300
/** The title over the canvas: cards start under it. */
export const HEAD = 88

/** Closer than a whole gap (a pixel off is not). */
const near = (a: Box, b: Box, t = GAP - 1) => a.x < b.x + b.w + t && b.x < a.x + a.w + t && a.y < b.y + b.h + t && b.y < a.y + a.h + t
/** How deep one card lies over another; under zero they do not touch. */
export const depth = (a: Box, b: Box) => Math.min(a.x + a.w - b.x, b.x + b.w - a.x, a.y + a.h - b.y, b.y + b.h - a.y)

/** `m` in line with the cards around it when one is within `reach`, else, with `dots`, on the dots. `size`: only its width. */
export function snap(m: Box, others: Box[], reach: number, dots = false, size = false): Box {
  let dx: number | null = null, dy: number | null = null
  const X = (to: number, from: number) => { const d = to - from; if (Math.abs(d) < reach && (dx === null || Math.abs(d) < Math.abs(dx) - 0.01)) dx = d }
  const Y = (to: number, from: number) => { const d = to - from; if (Math.abs(d) < reach && (dy === null || Math.abs(d) < Math.abs(dy) - 0.01)) dy = d }
  const right = m.x + m.w, foot = m.y + m.h
  for (const o of others) {
    if (Math.abs(o.x + o.w / 2 - m.x - m.w / 2) > 1100 || Math.abs(o.y + o.h / 2 - m.y - m.h / 2) > 800) continue
    const beside = m.y < o.y + o.h && o.y < foot, over = m.x < o.x + o.w && o.x < right
    X(o.x + o.w, right)
    if (beside) X(o.x - GAP, right)
    if (size) continue
    X(o.x, m.x); X(o.x + o.w / 2, m.x + m.w / 2)
    if (beside) X(o.x + o.w + GAP, m.x)
    Y(o.y, m.y); Y(o.y + o.h, foot)
    if (over) { Y(o.y + o.h + GAP, m.y); Y(o.y - GAP, foot) }
  }
  const dot = (a: number) => (dots ? Math.round(a / GAP) * GAP - a : 0)
  if (size) return { ...m, w: m.w + (dx ?? dot(m.w)) }
  return { ...m, x: m.x + (dx ?? dot(m.x)), y: m.y + (dy ?? dot(m.y)) }
}

/** What `m` lies on or too close to makes way, and pushes on what is behind it in the same direction. A card stays on the
 *  side it went to (`was`) until another is clearly nearer. While the drag goes on (`live`) only the cards named give way, and never ahead of it. */
export function push(m: Box, others: Box[], was: Record<string, Dir> = {}, live?: { ids: string[], not: Dir }) {
  const dirs: Record<string, Dir> = {}, to = new Map<string, Box>()
  const done: (Box & { dir?: Dir })[] = [m]
  const past = (n: Box, p: Box, d: Dir) => { if (d === 'l') n.x = p.x - GAP - n.w; else if (d === 'r') n.x = p.x + p.w + GAP; else if (d === 'u') n.y = p.y - GAP - n.h; else n.y = p.y + p.h + GAP }
  let rest = others
  for (;;) {
    let hit: Box | undefined, by: Box & { dir?: Dir } = m
    for (const p of done) { hit = rest.find((r) => near(p, r) && (!live || p.dir || live.ids.includes(r.id))); if (hit) { by = p; break } }
    if (!hit) break
    const o = hit
    let dir = by.dir
    if (!dir) {
      const ways = ([['l', o.x + o.w - m.x], ['r', m.x + m.w - o.x], ['u', o.y + o.h - m.y], ['d', m.y + m.h - o.y]] as [Dir, number][])
        .filter(([d]) => d !== live?.not).sort((a, b) => a[1] - b[1])
      const same = ways.find(([d]) => d === was[o.id])
      dir = same && same[1] < ways[0][1] + 72 ? same[0] : ways[0][0]
      dirs[o.id] = dir
    }
    const n = { ...o, dir }
    past(n, by, dir)
    // and on past any card that has already found its place
    for (let q; (q = done.find((z) => near(z, n)));) past(n, q, dir)
    rest = rest.filter((r) => r !== o)
    done.push(n); to.set(n.id, { id: n.id, x: n.x, y: n.y, w: n.w, h: n.h })
  }
  return { to, dirs }
}

/** The highest free place in three columns, the left one first. */
function free(put: Box[], w: number, h: number) {
  const ys = [0, ...put.map((b) => b.y + b.h + GAP)].filter((y) => y >= 0).sort((a, b) => a - b)
  for (const y of ys) for (const x of [0, 1, 2].map((i) => i * (WIDE + GAP))) if (!put.some((b) => near({ id: '', x, y, w, h }, b))) return { x, y }
  return { x: 0, y: ys[ys.length - 1] }
}

/** Every card's box, in the order given: where it was put, moved down when one above it has grown into it, else the first free place. */
export function lay(cards: { id: string, h: number }[], at: Record<string, [x: number, y: number, w: number]> = {}): Box[] {
  const put: Box[] = []
  const placed = cards.filter((c) => at[c.id]).map((c) => ({ id: c.id, x: at[c.id][0], y: at[c.id][1], w: at[c.id][2], h: c.h }))
  for (const b of placed.sort((p, q) => p.y - q.y || p.x - q.x)) {
    for (let o; (o = put.find((p) => near(p, b)));) b.y = o.y + o.h + GAP
    put.push(b)
  }
  for (const c of cards) if (!at[c.id]) put.push({ id: c.id, ...free(put, WIDE, c.h), w: WIDE, h: c.h })
  const by = new Map(put.map((b) => [b.id, b]))
  return cards.map((c) => by.get(c.id)!)
}

const edges = (b: Box[]) => ({ l: Math.min(...b.map((a) => a.x)), t: Math.min(...b.map((a) => a.y)), r: Math.max(...b.map((a) => a.x + a.w)), b: Math.max(...b.map((a) => a.y + a.h)) })
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v))

/** The largest zoom that shows every card. */
export function whole(b: Box[], w: number, h: number) {
  if (!b.length) return 1
  const e = edges(b)
  return Math.min((w - 56) / (e.r - e.l), (h - HEAD - 72) / (e.b - e.t))
}
/** All the cards in the middle, at `k` or as large as fits, never over life size. */
export function fit(b: Box[], w: number, h: number, k = clamp(whole(b, w, h), 0.25, 1)): Look {
  if (!b.length) return { x: 28, y: HEAD, k }
  const e = edges(b)
  return { k, x: Math.round((w - (e.r - e.l) * k) / 2 - e.l * k), y: Math.round(HEAD + Math.max(0, h - HEAD - 72 - (e.b - e.t) * k) / 3 - e.t * k) }
}
/** Not so far that no card is left in the window: a strip of them always is. */
export function bound(v: Look, b: Box[], w: number, h: number, slack = 0): Look {
  if (!b.length) return v
  const e = edges(b), S = 120
  return { k: v.k, x: clamp(v.x, S - (e.r + slack) * v.k, w - S - (e.l - slack) * v.k), y: clamp(v.y, HEAD + S - (e.b + slack) * v.k, h - S - (e.t - slack) * v.k) }
}
/** Zoomed to `k` around a point of the window. Out only as far as shows everything, and on the way there the cards come to the middle, by `pull` of the distance. */
export function zoom(v: Look, b: Box[], w: number, h: number, k: number, px: number, py: number, pull: number): Look {
  const most = whole(b, w, h)
  k = clamp(k, Math.max(0.25, Math.min(0.7, most * 0.9)), 2)
  const x = px - (px - v.x) * k / v.k, y = py - (py - v.y) * k / v.k
  if (k > v.k || k >= 1 || k > most) return { k, x, y }
  const m = fit(b, w, h, k)
  return { k, x: x + (m.x - x) * pull, y: y + (m.y - y) * pull }
}
