/* A folder dragged in the sidebar. Its name is taken where the pointer took it and hangs from there; the others make room where it would go, and a
   panel stands behind the whole group it would go into. Let go, the name glides into the list and is the row again. While it is dragged
   React draws nothing. A finger scrolls the list instead. */
import { flushSync } from 'react-dom'
import { calm, EASE, hung } from './motion.ts'

/** Beside `target`, or last in it. */
export type Goal = { target: string, at: boolean | 'in' }
export type Spot = { id: string, /** in a group */ child: boolean, /** has others in it */ head: boolean }
const ROW = 30, GAP = 8

/** How far down each folder's row stands: a group and what follows it have a gap above them, as `folders` in app.tsx gives them one. */
export function stand(rows: Spot[]) {
  const to = new Map<string, number>()
  let y = 0, last: Spot | undefined
  for (const r of rows) {
    if (!r.child) { if (last && (r.head || last.head)) y += GAP; last = r }
    to.set(r.id, y); y += ROW
  }
  return to
}

/** Every place `id` can go, as the list would be then. One with others in it goes between groups and takes them along. */
export function places(list: Spot[], id: string) {
  const from = list.findIndex((r) => r.id === id), me = list[from]
  let n = 1
  while (me.head && list[from + n]?.child) n++
  const mine = list.slice(from, from + n), rest = list.filter((r) => !mine.includes(r)), all: { rows: Spot[], child: boolean, into: string | null, goal: Goal | null }[] = []
  for (let i = 0; i <= rest.length; i++) for (const child of [true, false]) {
    const above = rest[i - 1], below = rest[i]
    if (child ? me.head || !above || !(above.head || above.child) : below?.child) continue
    const tops = rest.slice(0, i).filter((r) => !r.child), top = tops[tops.length - 1]
    const goal: Goal | null = i === from && child === me.child ? null
      : child ? (above.child ? { target: above.id, at: true } : below?.child ? { target: below.id, at: false } : { target: above.id, at: 'in' })
      : top ? { target: top.id, at: true } : below ? { target: below.id, at: false } : null
    all.push({ rows: [...rest.slice(0, i), ...(me.head ? mine : [{ ...me, child }]), ...rest.slice(i)], child, into: child ? top.id : null, goal })
  }
  return all
}

/** The one still gliding into the list: done at once when the next is taken. */
let landing: (() => void) | null = null

export function dragFolder(e: React.PointerEvent<HTMLElement>, id: string, place: (g: Goal) => void) {
  if (e.button || e.ctrlKey || e.pointerType === 'touch') return
  const btn = e.currentTarget, side = btn.closest<HTMLElement>('.side')!, root = document.documentElement
  const sx = e.clientX, sy = e.clientY
  let x = sx, y = sy, frame = 0, vel = { t: 0, x: sx, vx: 0 }
  let drag: { ghost: HTMLElement, panel: HTMLElement, hang: ReturnType<typeof hung>, /** where in the name it was taken */ ox: number, oy: number, /** how far in the name stands, less the label's own */ inset: number,
    rows: { el: HTMLElement, s: Spot, top: number }[], all: ReturnType<typeof places>, was: Map<string, number>, mine: string[], key: string } | null = null
  let now: ReturnType<typeof places>[number] | undefined
  const rowOf = (f: string) => side.querySelector<HTMLElement>(`.nav[data-folder="${CSS.escape(f)}"]`)?.closest<HTMLElement>('.row')

  /** The folders as they stand in the page: another device can change them meanwhile. */
  const listed = () => [...side.querySelectorAll<HTMLElement>(':scope > .row > .nav[data-folder]')].map((b) => b.dataset.folder + (b.dataset.child ?? '')).join()

  const aim = () => {
    const d = drag!, s = side.getBoundingClientRect(), me = d.rows.find((r) => r.s.id === id)!, first = d.rows[0].top, end = d.rows[d.rows.length - 1].top + ROW
    const top = y - s.top + side.scrollTop - d.oy, before = now, own = d.all.find((p) => !p.goal)
    // drawn to the right it would rather go into a group, to the left out of it
    const want = me.s.child ? x - sx > -24 : x - sx > 24, y0 = (p: typeof d.all[number]) => me.top + stand(p.rows).get(id)! - d.was.get(id)!
    // on a heading is in its group, just under it
    const on = (p: typeof d.all[number]) => { const i = p.rows.findIndex((r) => r.id === id), h = p.child && p.rows[i - 1]; return !!h && h.head && Math.abs(y0(p) - ROW - top) < 11 }
    const cost = (p: typeof d.all[number]) => (on(p) ? -12 : Math.abs(y0(p) - top) + (p.child === want ? 0 : 11)) - (p === before ? 4 : 0)
    // well away from the list it stays where it was
    now = x < s.left - 20 || x > s.right + 40 || top < first - 70 || top > end + 70 ? own : d.all.reduce((a, b) => (cost(b) < cost(a) ? b : a))
    if (now === before || !now) return
    const to = stand(now.rows), into = now.into
    for (const r of d.rows) if (!d.mine.includes(r.s.id)) r.el.style.transform = `translateY(${to.get(r.s.id)! - d.was.get(r.s.id)!}px)`
    const p = d.panel, shown = p.style.opacity === '1'
    if (into) {
      const h = d.rows.find((r) => r.s.id === into)!, i = now.rows.findIndex((r) => r.id === into)
      let n = 1
      while (now.rows[i + n]?.child) n++
      // it appears where it is wanted and only then glides
      p.style.transition = shown ? '' : 'opacity 180ms'
      p.style.transform = `translateY(${h.top + to.get(into)! - d.was.get(into)! - 3}px)`; p.style.height = n * ROW + 6 + 'px'
    }
    p.style.opacity = into ? '1' : '0'
  }
  const draw = () => {
    if (listed() !== drag!.key) { end(false); return }
    frame = requestAnimationFrame(draw)
    // at the edge of a long list it scrolls along
    const s = side.getBoundingClientRect(), E = 32, d = drag!
    side.scrollTop += y < s.top + E ? -Math.min(8, (s.top + E - y) / 4) : y > s.bottom - E ? Math.min(8, (y - s.bottom + E) / 4) : 0
    d.hang.to(x - d.ox, y - d.oy, performance.now() - vel.t < 60 ? vel.vx * 2 : 0)
    d.ghost.style.transform = `translate(${d.hang.h.x}px, ${d.hang.h.y}px)` + (calm() ? '' : ' ' + d.hang.turn)
    aim()
  }
  const start = () => {
    landing?.()
    const rows = [...side.querySelectorAll<HTMLElement>(':scope > .row')].flatMap((el) => {
      const b = el.querySelector<HTMLElement>('.nav[data-folder]:not([data-folder=""])')
      return b ? [{ el, s: { id: b.dataset.folder!, child: b.dataset.child === '1', head: el.classList.contains('fold-top') }, top: el.offsetTop }] : []
    })
    const list = rows.map((r) => r.s), all = places(list, id), at = list.findIndex((r) => r.id === id), r = btn.getBoundingClientRect()
    let n = 1
    while (list[at].head && list[at + n]?.child) n++
    const ghost = btn.cloneNode(true) as HTMLElement
    ghost.className = 'nav side-ghost' + (list[at].head ? ' bold' : '')
    ghost.removeAttribute('data-folder'); ghost.setAttribute('aria-hidden', 'true')
    const dot = ghost.querySelector<HTMLElement>('.dot'), pad = dot ? 28 : 12, inset = parseFloat(btn.style.paddingLeft) - pad
    ghost.style.paddingLeft = pad + 'px'
    if (dot) dot.style.left = '11px'
    document.body.append(ghost)
    const panel = document.createElement('div')
    panel.className = 'side-group'; panel.style.opacity = '0'; panel.style.width = btn.offsetWidth + 'px'
    side.append(panel)
    // taken beside the name, it comes under the hand
    const ox = Math.max(8, Math.min(sx - r.left - inset, ghost.offsetWidth - 14)), oy = sy - r.top, mine = list.slice(at, at + n).map((m) => m.id)
    ghost.style.transformOrigin = `${ox}px ${oy}px`
    drag = { ghost, panel, hang: hung(r.left + inset, r.top), ox, oy, inset, rows, all, was: stand(list), mine, key: listed() }
    for (const m of rows) if (mine.includes(m.s.id)) m.el.classList.add('held')
    root.classList.add('sorting')
    draw()
  }
  const moved = (m: PointerEvent) => {
    if (m.pointerId !== e.pointerId) return
    const t = performance.now(), dt = vel.t ? Math.max(1, t - vel.t) : 16
    vel = { t, x: m.clientX, vx: vel.vx * 0.6 + (m.clientX - vel.x) / dt * 0.4 }
    x = m.clientX; y = m.clientY
    if (!drag && Math.hypot(x - sx, y - sy) > 4) start()
  }
  const end = (drop: boolean) => {
    removeEventListener('pointermove', moved); removeEventListener('pointerup', up); removeEventListener('pointercancel', cancel); removeEventListener('blur', cancel); removeEventListener('keydown', key, true)
    cancelAnimationFrame(frame)
    if (!drag) return
    if (listed() !== drag.key) drop = false
    if (drop) aim()
    const { ghost: g, panel, rows, mine, inset } = drag, to = drop ? now?.goal : null, from = getComputedStyle(g).transform
    // the click that ends a drag opens nothing, nor the one when the button comes up after Esc; the next press is a new one
    const eat = (c: Event) => { c.stopPropagation(); c.preventDefault() }
    const eaten = () => { removeEventListener('click', eat, true); removeEventListener('pointerdown', eaten, true); removeEventListener('pointerup', soon, true) }
    const soon = () => { setTimeout(eaten) }
    addEventListener('click', eat, true); addEventListener('pointerdown', eaten, true)
    if (drop) soon(); else addEventListener('pointerup', soon, true)
    // from where they stand now, room made, to where they belong
    const was = new Map(rows.map((r) => [r.s.id, r.el.getBoundingClientRect().top]))
    panel.remove()
    if (to) flushSync(() => place(to))
    root.classList.remove('sorting')   // only now: it also keeps useGlide (motion.ts) from moving the same rows
    for (const r of rows) r.el.style.transform = ''
    const held = mine.flatMap((m) => rowOf(m) ?? []), me = rowOf(id), r = me?.querySelector('.nav')?.getBoundingClientRect()
    const done = () => {
      if (landing === done) landing = null
      g.remove(); for (const el of [...held, ...rows.filter((o) => mine.includes(o.s.id)).map((o) => o.el)]) el.classList.remove('held')
    }
    if (calm() || !r) { done(); return }
    for (const { s } of rows) {
      const el = mine.includes(s.id) ? null : rowOf(s.id), d = el ? was.get(s.id)! - el.getBoundingClientRect().top : 0
      if (el && Math.abs(d) > 0.5) el.animate([{ transform: `translateY(${d}px)` }, { transform: 'none' }], { duration: 240, easing: EASE })
    }
    for (const el of held) el.classList.add('held')
    g.classList.add('lands'); landing = done
    g.animate([{ transform: from }, { transform: `translate(${r.left + inset}px, ${r.top}px)` }], { duration: 280, easing: EASE, fill: 'forwards' }).onfinish = done
  }
  const up = (m: PointerEvent) => { if (m.pointerId === e.pointerId) end(true) }
  const cancel = () => end(false)
  const key = (k: KeyboardEvent) => { if (k.key === 'Escape' && drag) { k.preventDefault(); k.stopPropagation(); end(false) } }
  addEventListener('pointermove', moved); addEventListener('pointerup', up); addEventListener('pointercancel', cancel); addEventListener('blur', cancel); addEventListener('keydown', key, true)
}
