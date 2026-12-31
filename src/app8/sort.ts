/* A folder dragged in the sidebar. Its name comes along beside the pointer, clear of what it points at; a line shows where it would go, set in as deep as it would
   be, and a heading it would go into lights up; let go, it and the rows around it glide to their places. While it is dragged
   React draws nothing. A finger scrolls the list instead. */
import { flushSync } from 'react-dom'
import { calm } from './board.tsx'

/** Beside `target`, or last in it. */
type Goal = { target: string, at: boolean | 'in' }
const EASE = 'cubic-bezier(0.2, 0.9, 0.25, 1)'

export function dragFolder(e: React.PointerEvent<HTMLElement>, id: string, hasKids: boolean, place: (g: Goal) => void) {
  if (e.button || e.ctrlKey || e.pointerType === 'touch') return
  const btn = e.currentTarget, row = btn.closest<HTMLElement>('.row')!, side = btn.closest<HTMLElement>('.side')!
  const sx = e.clientX, sy = e.clientY
  let x = sx, y = sy, ghost: HTMLElement | null = null, line: HTMLElement | null = null, lit: Element | null = null
  let goal: Goal | null = null, frame = 0, inset = 0   // how far in the row's name stands, less the label's own

  /** The rows it can go beside or into, as they stand now: not those behind "with nothing open", which have no order of their own. */
  const rows = () => [...side.querySelectorAll<HTMLElement>(':scope > .row > .nav[data-folder]:not([data-folder=""])')]
    .map((el) => ({ el, id: el.dataset.folder!, child: el.dataset.child === '1', head: !!el.closest('.fold-top'), r: el.getBoundingClientRect() }))

  const aim = () => {
    const all = rows(), s = side.getBoundingClientRect()
    goal = null
    let into: Element | null = null, at: { y: number, child: boolean } | null = null
    const near = all.reduce<typeof all[number] | null>((a, b) => (!a || Math.abs(y - b.r.top - b.r.height / 2) < Math.abs(y - a.r.top - a.r.height / 2) ? b : a), null)
    if (near && x > s.left - 20 && x < s.right + 40 && y > near.r.top - 24 && y < near.r.bottom + 24) {
      const i = all.indexOf(near)
      let top = i
      while (top > 0 && all[top].child) top--
      let end = top
      while (all[end + 1]?.child) end++
      const f = (y - near.r.top) / near.r.height, last = end === all.length - 1
      if (hasKids) {
        // a heading goes before or after a whole group, never into one
        const after = y > (all[top].r.top + all[end].r.bottom) / 2
        goal = { target: all[top].id, at: after }; at = { y: after ? all[end].r.bottom : all[top].r.top, child: false }
      } else if (near.head && f > 0.25 && !(last && f > 0.75 && end === i)) { goal = { target: near.id, at: 'in' }; into = near.el }
      else { const after = f > 0.5; goal = { target: near.id, at: after }; at = { y: after ? near.r.bottom : near.r.top, child: near.child } }
      // past the last group is the end of the list
      if (last && !hasKids && y > all[end].r.bottom + 6) { goal = { target: all[top].id, at: true }; into = null; at = { y: all[end].r.bottom + 5, child: false } }
      if (goal.target === id) { goal = null; into = null; at = null }
    }
    if (into !== lit) { lit?.classList.remove('drop'); lit = into; lit?.classList.add('drop') }
    const l = line!, was = l.style.opacity === '1'
    l.style.opacity = at ? '1' : '0'
    if (at) {
      const left = s.left + (at.child ? 24 : 8)
      // it appears where it is wanted and only then glides
      l.style.transition = was ? '' : 'opacity 120ms'
      l.style.width = s.left + 204 - left + 'px'
      l.style.transform = `translate(${left}px, ${Math.round(at.y) - 1}px)`
    }
  }
  const draw = () => {
    frame = requestAnimationFrame(draw)
    // at the edge of a long list it scrolls along
    const s = side.getBoundingClientRect(), E = 32
    side.scrollTop += y < s.top + E ? -Math.min(8, (s.top + E - y) / 4) : y > s.bottom - E ? Math.min(8, (y - s.bottom + E) / 4) : 0
    ghost!.style.transform = `translate(${x + 14}px, ${y + 4}px)`
    aim()
  }
  const start = () => {
    ghost = btn.cloneNode(true) as HTMLElement
    ghost.className = 'nav side-ghost' + (row.classList.contains('fold-top') ? ' title' : '')
    ghost.removeAttribute('data-folder'); ghost.setAttribute('aria-hidden', 'true')
    const dot = ghost.querySelector<HTMLElement>('.dot'), pad = dot ? 28 : 12
    inset = parseFloat(btn.style.paddingLeft) - pad
    ghost.style.paddingLeft = pad + 'px'
    if (dot) dot.style.left = '11px'
    line = document.createElement('div'); line.className = 'side-line'; line.style.opacity = '0'
    document.body.append(line, ghost)
    row.classList.add('held'); document.documentElement.classList.add('sorting')
    draw()
  }
  const moved = (m: PointerEvent) => {
    if (m.pointerId !== e.pointerId) return
    x = m.clientX; y = m.clientY
    if (!ghost && Math.hypot(x - sx, y - sy) > 4) start()
  }
  const end = (drop: boolean) => {
    removeEventListener('pointermove', moved); removeEventListener('pointerup', up); removeEventListener('pointercancel', cancel); removeEventListener('blur', cancel); removeEventListener('keydown', key, true)
    cancelAnimationFrame(frame)
    if (!ghost) return
    if (drop) aim()
    const g = ghost, to = drop ? goal : null, from = g.getBoundingClientRect()
    // the click that ends a drag opens nothing, nor the one when the button comes up after Esc; the next press is a new one
    const eat = (c: Event) => { c.stopPropagation(); c.preventDefault() }
    const eaten = () => { removeEventListener('click', eat, true); removeEventListener('pointerdown', eaten, true); removeEventListener('pointerup', soon, true) }
    const soon = () => { setTimeout(eaten) }
    addEventListener('click', eat, true); addEventListener('pointerdown', eaten, true)
    if (drop) soon(); else addEventListener('pointerup', soon, true)
    lit?.classList.remove('drop'); line!.remove(); document.documentElement.classList.remove('sorting')
    const all = () => [...side.querySelectorAll<HTMLElement>('.row')]
    const was = new Map(all().map((el) => [el, el.getBoundingClientRect().top])), name = (el: Element) => el.querySelector<HTMLElement>('.nav')?.dataset.folder
    const byName = new Map([...was].flatMap(([el, t]): [string, number][] => { const n = name(el); return n ? [[n, t]] : [] }))
    if (to) flushSync(() => place(to))
    const mine = side.querySelector<HTMLElement>(`.nav[data-folder="${CSS.escape(id)}"]`)?.closest<HTMLElement>('.row')
    if (!calm() && to) for (const el of all()) {
      const t = was.get(el) ?? byName.get(name(el) ?? '')
      const d = t === undefined || el === mine ? 0 : t - el.getBoundingClientRect().top
      if (Math.abs(d) > 0.5) el.animate([{ transform: `translateY(${d}px)` }, { transform: 'none' }], { duration: 240, easing: EASE })
    }
    const done = () => { g.remove(); row.classList.remove('held'); mine?.classList.remove('held') }
    const r = mine?.querySelector('.nav')?.getBoundingClientRect()
    // its row shut away behind "with nothing open": it fades where it was let go
    if (calm() || !mine || !r) { done(); return }
    const shut = !!mine.closest('.kids:not(.open)')
    mine.classList.add('held')
    g.animate([{ transform: `translate(${from.left}px, ${from.top}px)`, opacity: 1 }, shut ? { transform: `translate(${from.left}px, ${from.top}px) scale(0.96)`, opacity: 0 } : { transform: `translate(${r.left + inset}px, ${r.top}px)`, opacity: 1 }],
      { duration: 240, easing: EASE, fill: 'forwards' }).onfinish = done
  }
  const up = (m: PointerEvent) => { if (m.pointerId === e.pointerId) end(true) }
  const cancel = () => end(false)
  const key = (k: KeyboardEvent) => { if (k.key === 'Escape' && ghost) { k.preventDefault(); k.stopPropagation(); end(false) } }
  addEventListener('pointermove', moved); addEventListener('pointerup', up); addEventListener('pointercancel', cancel); addEventListener('blur', cancel); addEventListener('keydown', key, true)
}
