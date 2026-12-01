/**
 * Where each note sits on the Graph page. Notes in a folder gather round that folder's spot, linked
 * notes are drawn together, and everything is pushed apart enough to read. The same notes land in
 * the same places every time (each note's start comes from its id, not from chance), so the picture
 * is one you learn, and a new note moves nothing far.
 */

export interface Group { id: string, parent: string | null }
export interface Point { x: number, y: number }
export interface Layout { w: number, h: number, pos: Point[], centre: Map<string, Point> }

/** A number in [0, 1) from a string: the same id, the same number, on every device. */
function hash(s: string, salt: number) {
  let h = 2166136261 ^ salt
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619)
  h = Math.imul(h ^ (h >>> 15), 2246822507)
  return ((h ^ (h >>> 13)) >>> 0) / 4294967296
}

/** Each group's spot: top-level groups round an ellipse, in the order given, a sub-group between its
 *  parent and the middle, fanned out if a parent has several. */
function centres(groups: Group[], w: number, h: number) {
  const out = new Map<string, Point>()
  const top = groups.filter((g) => !g.parent || !groups.some((p) => p.id === g.parent))
  const mid = { x: w / 2, y: h / 2 }
  top.forEach((g, i) => {
    if (top.length === 1) { out.set(g.id, mid); return }
    const a = -Math.PI * 0.8 + (i / top.length) * Math.PI * 2
    out.set(g.id, { x: mid.x + Math.cos(a) * w * 0.32, y: mid.y + Math.sin(a) * h * 0.3 })
  })
  for (const g of groups) {
    if (out.has(g.id)) continue
    const p = out.get(g.parent!) ?? mid
    const kids = groups.filter((k) => k.parent === g.parent)
    const turn = (kids.indexOf(g) - (kids.length - 1) / 2) * 0.6
    const dx = (mid.x - p.x) * 0.45, dy = (mid.y - p.y) * 0.45
    out.set(g.id, { x: p.x + dx * Math.cos(turn) - dy * Math.sin(turn), y: p.y + dx * Math.sin(turn) + dy * Math.cos(turn) })
  }
  return out
}

/**
 * Lay out `nodes` (each in a group) joined by `edges` (index pairs). The space grows with the number
 * of notes, so each gets about the same room; the page scales it to fit.
 */
export function layoutGraph(nodes: { id: string, group: string }[], edges: [number, number][], groups: Group[]): Layout {
  const n = nodes.length
  const w = Math.max(900, Math.sqrt(n) * 190), h = w * 0.62
  const centre = centres(groups, w, h)
  const at = (g: string) => centre.get(g) ?? { x: w / 2, y: h / 2 }
  const room = (w * h) / Math.max(n, 1)
  const push = room * 0.12, rest = Math.sqrt(room) * 0.65, pull = 0.03
  const pos = nodes.map((v) => ({ x: at(v.group).x + (hash(v.id, 1) - 0.5) * rest * 1.5, y: at(v.group).y + (hash(v.id, 2) - 0.5) * rest * 1.5 }))
  // ponytail: every pair pushes every other, O(n²) a round; Barnes–Hut if notes ever pass a few thousand
  const rounds = Math.max(60, Math.min(320, Math.round(320 * 300 / Math.max(n, 1))))
  const step = rest * 0.14
  for (let r = 0; r < rounds; r++) {
    const f = pos.map(() => ({ x: 0, y: 0 }))
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
      const dx = pos[i].x - pos[j].x, dy = pos[i].y - pos[j].y
      const d2 = Math.max(dx * dx + dy * dy, 25), d = Math.sqrt(d2), k = push / d2
      f[i].x += dx / d * k; f[i].y += dy / d * k; f[j].x -= dx / d * k; f[j].y -= dy / d * k
    }
    for (const [a, b] of edges) {
      const dx = pos[b].x - pos[a].x, dy = pos[b].y - pos[a].y, d = Math.max(Math.hypot(dx, dy), 1), k = 0.03 * (d - rest)
      f[a].x += dx / d * k; f[a].y += dy / d * k; f[b].x -= dx / d * k; f[b].y -= dy / d * k
    }
    const cool = 1 - r / rounds
    nodes.forEach((v, i) => {
      const c = at(v.group)
      const fx = f[i].x + (c.x - pos[i].x) * pull, fy = f[i].y + (c.y - pos[i].y) * pull
      pos[i].x = Math.min(w - 40, Math.max(40, pos[i].x + Math.max(-step, Math.min(step, fx)) * cool))
      pos[i].y = Math.min(h - 40, Math.max(40, pos[i].y + Math.max(-step, Math.min(step, fy)) * cool))
    })
  }
  return { w, h, pos, centre }
}
