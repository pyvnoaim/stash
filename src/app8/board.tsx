/* A folder as a canvas: its notes as cards you move around. A click opens one, a point is finished or dragged to another
   list right here, a card dropped on a folder in the sidebar moves there.

   While something is dragged, moved or zoomed, React draws nothing: one frame at a time writes `transform` on the cards and
   the canvas, and only what is let go of is stored. */
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Check, ChevronRight, LayoutDashboard, Maximize2, Minus, Plus } from 'lucide-react'
import { flushSync } from 'react-dom'
import { bound, depth, fit, GAP, HEAD, lay, push, snap, WIDE, zoom, type Box, type Dir, type Look, whole } from '../lib/board.ts'
import { addLines, pointList, resolveDay, tasksIn } from '../lib/notes.ts'
import { plain } from '../lib/format.ts'
import { calm, EASE, hung, turning } from './motion.ts'
import { useToday } from './due.tsx'
import { boardOf, bucket, byPlace, dayLabel, finishPoint, folderColor, getState, homeless, isTodo, live, move, movePoint, openIn, setBoard, setBody, setTitle, foldersIn, titleOf, type Note, type State } from './store.ts'


/** From a card to its page and back: the one grows out of the other, and its title travels along. `from` and `to` give the box and the title. */
type Pair = () => [Element | null | undefined, Element | null | undefined]
let morphs = 0, shown: ReturnType<Pair> = [null, null]
export function morph(from: Pair, change: () => void, to: Pair) {
  const a = from()
  if (!a[0] || !document.startViewTransition || calm()) { change(); return }
  const name = (p: ReturnType<Pair>, on: boolean) => p.forEach((e, i) => { if (e) (e as HTMLElement).style.viewTransitionName = on ? ['note', 'note-title'][i] : '' })
  // one that is still running is cut short by this one, and its names and class are this one's now
  name(shown, false)
  name(a, true); shown = a
  const html = document.documentElement, mine = ++morphs
  html.classList.toggle('note-back', from === sheetOf)
  const t = document.startViewTransition(() => {
    turning.on = true; flushSync(change); turning.on = false
    name(a, false)
    if (mine !== morphs) return
    shown = to(); name(shown, true)
    // a finished note has no card to go back into: its page just fades
    if (!shown[0]) html.classList.remove('note-back')
  })
  t.ready.catch(() => {})   // cut short by the next one
  // meanwhile the browser gives every click to the page itself: a double-click on a folder still has to reach it, to rename it
  const twice = (e: MouseEvent) => {
    if (e.target !== html) return
    t.skipTransition()
    void t.finished.finally(() => document.elementFromPoint(e.clientX, e.clientY)?.closest('.side .nav')?.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })))
  }
  html.addEventListener('dblclick', twice)
  void t.finished.finally(() => html.removeEventListener('dblclick', twice))
  void t.finished.finally(() => { if (mine === morphs) { name(shown, false); html.classList.remove('note-back') } })
}
export const cardOf: (id: string) => Pair = (id) => () => { const c = document.querySelector(`.board [data-card="${CSS.escape(id)}"]`); return [c?.querySelector('.bd-in'), c?.querySelector('.bd-t > span')] }
export const sheetOf: Pair = () => [document.querySelector('.sheet.note'), document.querySelector('.sheet.note .title')]

/* ---------- a card ---------- */
type Row = { t: 'point', i: number, text: string, box: boolean, due?: string } | { t: 'sub' | 'text' | 'h', text: string } | { t: 'pic', src: string }
const ROWS = 10
const rowsOf = (n: Note) => {
  const points = new Map(pointList(n.body).map((p, i) => [p.line, { ...p, i }])), rows: Row[] = []
  let code = false
  n.body.split(/\r?\n/).forEach((l, line) => {
    if (/^\s*```/.test(l)) { code = !code; return }
    const p = points.get(line), pic = l.match(/^!\[[^\]]*\]\(([^)\s]+)\)\s*$/)
    if (!line || !l.trim() || (!code && (/^\s*- \[[xX]\] /.test(l) || /^\s*(-{3,}|\*{3,}|_{3,})\s*$/.test(l)))) return
    if (p) rows.push({ t: 'point', i: p.i, text: p.text, box: p.box, due: resolveDay(p.text.match(/@(\d{4}-\d{2}-\d{2})/)?.[1] ?? '') ?? undefined })
    else if (pic) rows.push({ t: 'pic', src: pic[1] })
    else if (code) rows.push({ t: 'text', text: l })
    else if (plain(l)) rows.push({ t: /^#{1,6} /.test(l) ? 'h' : /^\s+([-*+]|\d+[.)]) /.test(l) ? 'sub' : 'text', text: plain(l) })
  })
  return { rows, points: points.size }
}

/** Drawn again only when its own note changes, or a point over it does: `gone` is the one being dragged out, `slot` where one would land. */
const Card = memo(function Card({ n, today, gone, slot, named }: { /** Set while its name is being typed. */ named?: () => void, n: Note, today: string, gone: number | null, slot: number | null }) {
  const { rows, points } = useMemo(() => rowsOf(n), [n])
  const title = titleOf(n), key = title.toLowerCase()
  const list = points > 0 || key === 'todo' || key === 'ideas'
  const label = key === 'ideas' ? 'Add an idea' : `Add to ${title || 'the list'}`
  const seen = new Map<string, number>()
  const gap = <div key="slot" className="bd-p slot" />
  const out: React.ReactNode[] = []
  let k = 0
  for (const r of rows.slice(0, ROWS)) {
    if (r.t === 'point') {
      if (r.i === gone) continue
      if (k++ === slot) out.push(gap)
      // by its words, so the others keep their own row when one goes
      const nth = (seen.get(r.text) ?? 0) + 1; seen.set(r.text, nth)
      const text = plain(r.text) || r.text
      out.push(
        <div key={r.text + '\n' + nth} className="bd-p" data-i={r.i}>
          <button type="button" className={'bd-dot' + (r.box ? ' box' : '')} title={r.box ? 'Click: tick. Drag: move' : 'Click: done. Drag: move'} aria-label={'Done: ' + text} onClick={(e) => { if (!e.detail) finish(e.currentTarget.parentElement!, n.id, r.i, r.text) }}><i><Check size={10} strokeWidth={3} aria-hidden="true" /></i></button>
          <span data-raw={r.text}>{text}{r.due && <em className={bucket(r.due, today) === 'over' ? 'late' : ''}>{dayLabel(r.due, today)}</em>}</span>
        </div>)
    } else out.push(r.t === 'pic' ? <img key={out.length} src={r.src} alt="" loading="lazy" draggable={false} /> : <p key={out.length} className={r.t}>{r.text}</p>)
  }
  if (slot !== null && slot >= k) {
    // after the last point there is, not after the text under the list
    const last = out.findLastIndex((x) => ((x as React.ReactElement<{ className?: string }>).props.className ?? '').startsWith('bd-p'))
    out.splice(last < 0 ? out.length : last + 1, 0, gap)
  }
  return (
    <div className="bd-in">
      {named ? <input className="bd-name" aria-label="Title" placeholder="Title" defaultValue={title} onChange={(e) => setTitle(n.id, e.target.value)}
        // another window in front leaves the field active: only a blur within the page ends it
        onBlur={(e) => { if (document.activeElement !== e.currentTarget) named() }}
        onKeyDown={(e) => { if ((e.key === 'Enter' && !e.nativeEvent.isComposing) || e.key === 'Escape') { e.preventDefault(); e.currentTarget.blur() } }} />
      : <button type="button" className="bd-t" onClick={(e) => { if (!e.detail) openCard(n.id) }}><span>{title || 'Untitled'}</span>{points > 0 && <small>{points}</small>}<Maximize2 size={13} strokeWidth={1.5} aria-hidden="true" /></button>}
      {out}
      {rows.length > ROWS && <p className="more">{rows.length - ROWS} more</p>}
      {list && <input aria-label={label} placeholder={label} onKeyDown={(e) => {
        const f = e.currentTarget
        if (e.key === 'Escape') { f.value = ''; f.blur() }
        if (e.key !== 'Enter' || e.nativeEvent.isComposing || !f.value.trim()) return
        const now = getState().doc.notes.find((x) => x.id === n.id)
        if (now) setBody(n.id, addLines(now.body, f.value.trim()))
        f.value = ''
      }} />}
      <span className="bd-grip" aria-hidden="true" />
    </div>
  )
})
/** A folder inside this one: what its todo starts with, or else the open tasks in its other notes, or what notes it has. */
const FolderCard = memo(function FolderCard({ name, color, notes, open }: { name: string, color?: string, notes: Note[], open: () => void }) {
  const todo = notes.find(isTodo), listed = todo ? pointList(todo.body) : [], points = listed.length ? listed : notes.flatMap((n) => tasksIn(n.body)), left = notes.reduce((n, x) => n + openIn(x), 0)
  return (
    <div className="bd-in">
      <button type="button" className="bd-t" onClick={(e) => { if (!e.detail) open() }}><i className="bd-f" style={{ background: color }} /><span>{name}</span>{left > 0 && <small>{left}</small>}<ChevronRight size={14} strokeWidth={1.5} aria-hidden="true" /></button>
      {points.slice(0, 5).map((p, i) => <p key={i} className="one">{plain(p.text) || p.text}</p>)}
      {points.length > 5 && <p className="more">{points.length - 5} more</p>}
      {!points.length && <p className="more">{notes.map((n) => plain(titleOf(n)) || 'Untitled').join(', ') || 'No notes yet'}</p>}
      <span className="bd-grip" aria-hidden="true" />
    </div>
  )
})
const openCard = (id: string) => dispatchEvent(new CustomEvent('stash:card', { detail: id }))

/** The dot fills, the line fades and the rows under it close up; then it leaves the note. */
function finish(row: HTMLElement, id: string, i: number, text: string) {
  if (row.classList.contains('fin')) return
  row.classList.add('fin')
  const end = () => finishPoint(id, i, text)
  if (calm()) { end(); return }
  const h = row.offsetHeight + 'px'
  row.style.overflow = 'hidden'
  const a = row.animate([{ height: h, opacity: 1 }, { height: h, opacity: 0.35, offset: 0.5, easing: 'cubic-bezier(0.3, 0, 0.2, 1)' }, { height: '0px', minHeight: '0px', opacity: 0 }], { duration: 420, fill: 'forwards' })
  // Undo puts the same row back: it must not come back shut
  a.onfinish = () => { flushSync(end); a.cancel(); row.classList.remove('fin'); row.style.overflow = '' }
}

/* ---------- the canvas ---------- */
/** How each canvas was left, on this device. */
const LOOKS = 'stash8-looks'
const looks: Record<string, Look> = (() => { try { return JSON.parse(localStorage.getItem(LOOKS) ?? '{}') } catch { return {} } })()
let lookTimer = 0
const keepLook = (key: string, v: Look | null) => {
  if (v) looks[key] = v; else delete looks[key]
  clearTimeout(lookTimer)
  lookTimer = window.setTimeout(() => { try { localStorage.setItem(LOOKS, JSON.stringify(looks)) } catch { /* private window */ } }, 400)
}
/** A picture of the canvas being left, which fades as the next one comes. */
let left: HTMLElement | null = null

type Grab = { sx: number, sy: number, px: number, py: number, moved: boolean, ptr: number } & (
  | { kind: 'pan', x: number, y: number }
  | { kind: 'card' | 'size', id: string, ox: number, oy: number }
  | { kind: 'point', id: string, i: number, text: string, row: HTMLElement })

export interface BoardActions { open: (id: string) => void, menu: (id: string, x: number, y: number) => void, drag: (id: string | null) => void, add: (folder: string | null, made?: (id: string) => void) => void, folder: (id: string | null) => void, named: () => void }

export const Board = memo(function Board({ doc, saved, folder, naming, under: covered, open, act }: { /** A note lies over it. */ under: boolean, /** Which one: its card is away while it is a page. */ open?: string, /** The new card whose name is being typed. */ naming: string | null, doc: State['doc'], saved: ReturnType<typeof boardOf>, folder: string | null, act: BoardActions }) {
  const notes = useMemo(() => {
    const loose = homeless(doc)
    return live(doc).filter((n) => !n.done && (folder ? n.folder === folder : loose(n))).sort((a, b) => +(a.id === naming) - +(b.id === naming) || byPlace(a, b))   // a new one last, until it has its name
  }, [doc.notes, doc.folders, folder, naming]) // eslint-disable-line react-hooks/exhaustive-deps
  const kids = useMemo(() => {
    const all = live(doc).filter((n) => !n.done).sort(byPlace)
    return (folder ? foldersIn(doc.folders, folder) : []).map((f) => ({ id: f.id, name: f.name, color: folderColor(doc, f.id), notes: all.filter((n) => n.folder === f.id) }))
  }, [doc.notes, doc.folders, folder]) // eslint-disable-line react-hooks/exhaustive-deps
  const key = folder ?? 'inbox', today = useToday()
  const host = useRef<HTMLElement>(null), world = useRef<HTMLDivElement>(null), dots = useRef<HTMLDivElement>(null), under = useRef<HTMLDivElement>(null)
  const label = useRef<HTMLButtonElement>(null), back = useRef<HTMLButtonElement>(null), tidy = useRef<HTMLButtonElement>(null), ghost = useRef<HTMLDivElement>(null)
  // the point being dragged and where it would land: rare changes, so these are drawn by React
  const [over, setOver] = useState<{ from: string, i: number, to: string | null, at: number } | null>(null)
  const now = useRef({ notes, kids, saved, act, folder })
  now.current = { notes, kids, saved, act, folder }

  const [on] = useState(() => {
    let boxes: Box[] = [], look: Look | null = looks[key] ?? null, g: Grab | null = null
    let frame = 0, fly = 0, rest = 0, wake = 0, glideT = 0
    let size = { w: 0, h: 0, l: 0, t: 0 }
    let vel = { t: 0, x: 0, y: 0, vx: 0, vy: 0 }
    let plan: { raw: Box, land: Box, ids: string[], live: boolean, to: Map<string, Box> } | null = null
    let dirs: Record<string, Dir> = {}, target: string | null | undefined, hot: Element | null = null
    let slot: { to: string | null, at: number } = { to: null, at: 0 }
    let opening = true
    let hang = hung(0, 0), setT = 0
    const wrote = new Map<string, string>()
    const el = (id: string) => world.current?.querySelector<HTMLElement>(`[data-card="${CSS.escape(id)}"]`)
    const at = (id: string, x: number, y: number) => {
      const t = `translate(${x}px, ${y}px)`
      if (wrote.get(id) === t) return
      wrote.set(id, t); const e = el(id); if (e) e.style.transform = t
    }
    const measure = () => { const r = host.current!.getBoundingClientRect(); size = { w: r.width, h: r.height, l: r.left, t: r.top } }

    /** The canvas where it is: composited, nothing is painted again unless the zoom changes. */
    let tile = 0
    const show = (v: Look, keep = true) => {
      const was = look
      look = v
      if (keep) keepLook(key, v)
      world.current!.style.transform = `translate(${v.x}px, ${v.y}px) scale(${v.k})`
      const step = GAP * v.k * (v.k < 0.3 ? 4 : v.k < 0.6 ? 2 : 1), d = dots.current!
      if (step !== tile) { tile = step; d.style.backgroundSize = `${step}px ${step}px` }
      d.style.transform = `translate(${((v.x % step) + step) % step}px, ${((v.y % step) + step) % step}px)`
      if (was?.k !== v.k || !label.current!.textContent) label.current!.textContent = Math.round(v.k * 100) + '%'
      // the fade under the title costs a layer of its own: only while a card is there
      under.current!.classList.toggle('fade', boxes.some((b) => b.y * v.k + v.y < HEAD && (b.y + b.h) * v.k + v.y > 0))
      back.current!.hidden = !!g || !boxes.length || boxes.some((b) => { const x = b.x * v.k + v.x, y = b.y * v.k + v.y; return x + b.w * v.k > 40 && x < size.w - 40 && y + b.h * v.k > 110 && y < size.h - 30 })
    }
    const glide = (v: Look, keep = true) => {
      host.current!.classList.add('glide'); clearTimeout(glideT)
      glideT = window.setTimeout(() => { host.current?.classList.remove('glide'); if (look && keep) show(look) }, 340)
      show(v, keep)
    }
    const home = () => { glide(fit(boxes, size.w, size.h), false); keepLook(key, null) }

    /** Every card in its place, measured as it is drawn now. */
    const settle = () => {
      if (g?.moved && g.kind !== 'point') return
      const { saved } = now.current, all = [...now.current.kids, ...now.current.notes], pos = saved ?? {}
      measure()
      const els = all.map((n) => el(n.id)!)
      all.forEach((n, i) => { els[i].style.width = (pos[n.id]?.[2] ?? WIDE) + 'px' })
      const cards = all.map((n, i) => ({ id: n.id, h: els[i].offsetHeight }))
      boxes = lay(cards, pos)
      for (const id of wrote.keys()) if (!all.some((n) => n.id === id)) wrote.delete(id)
      for (const b of boxes) at(b.id, b.x, b.y)
      const own = saved ? lay(cards) : boxes
      tidy.current!.hidden = boxes.every((b, i) => Math.abs(b.x - own[i].x) + Math.abs(b.y - own[i].y) + Math.abs(b.w - WIDE) < 2)
      // everything fits at the zoom it was left at: in the middle, not where it lay when there were fewer cards or another window
      if (opening && look && whole(boxes, size.w, size.h) >= look.k) look = fit(boxes, size.w, size.h, look.k)
      opening = false
      if (!look) show(fit(boxes, size.w, size.h), false)
      else show(bound(look, boxes, size.w, size.h), !!looks[key])
    }

    /* past its limit the canvas gives a little, and comes back when it is let go */
    const rub = (v: Look): Look => {
      const t = bound(v, boxes, size.w, size.h), f = (d: number) => Math.sign(d) * 90 * (1 - 1 / (Math.abs(d) * 0.5 / 90 + 1))
      return { k: v.k, x: t.x + f(v.x - t.x), y: t.y + f(v.y - t.y) }
    }
    const calmDown = () => { const b = bound(look!, boxes, size.w, size.h); if (b.x !== look!.x || b.y !== look!.y) glide(b); else show(b) }
    const fling = (vx: number, vy: number) => {
      if (calm() || Math.hypot(vx, vy) < 0.15) { calmDown(); return }
      let last = performance.now()
      const go = (t: number) => {
        const dt = Math.min(32, t - last); last = t
        const f = 0.9955 ** dt; vx *= f; vy *= f
        const v = { ...look!, x: look!.x + vx * dt, y: look!.y + vy * dt }, b = bound(v, boxes, size.w, size.h)
        show(v)
        if (Math.hypot(vx, vy) < 0.03 || Math.hypot(b.x - v.x, b.y - v.y) > 40) calmDown(); else fly = requestAnimationFrame(go)
      }
      fly = requestAnimationFrame(go)
    }
    const still = () => { cancelAnimationFrame(fly); if (host.current?.classList.contains('glide')) { clearTimeout(glideT); host.current.classList.remove('glide') } }

    const inWorld = (px: number, py: number) => ({ x: (px - size.l - look!.x) / look!.k, y: (py - size.t - look!.y) / look!.k })
    const rawOf = (m: Extract<Grab, { ox: number }>, me: Box): Box => {
      const p = inWorld(m.px, m.py)
      return m.kind === 'size' ? { ...me, w: Math.max(200, Math.min(640, p.x - m.ox)) } : { ...me, x: p.x - m.ox, y: p.y - m.oy }
    }
    const say = (text: string | null) => {
      const e = ghost.current!
      e.hidden = text === null
      if (text === null || !g) return
      if (e.textContent !== text) e.textContent = text
      e.style.transform = `translate(${g.px + 12}px, ${g.py - 18}px)`
    }

    const isKid = (id: string) => now.current.kids.some((f) => f.id === id)
    /** One frame of whatever is being dragged. */
    const draw = () => {
      frame = 0
      if (!g?.moved || !look) return
      if (g.kind === 'pan') { show(rub({ ...look, x: g.x + g.px - g.sx, y: g.y + g.py - g.sy })); return }
      if (g.kind === 'point') {
        say(plain(g.text) || g.text)
        const p = inWorld(g.px, g.py), { notes } = now.current, from = g
        const b = boxes.find((a) => p.x > a.x && p.x < a.x + a.w && p.y > a.y - 10 && p.y < a.y + a.h + 10)
        const n = b && notes.find((x) => x.id === b.id), e = n && el(n.id)
        let at = 0
        if (e?.querySelector('input')) {
          for (const r of e.querySelectorAll('.bd-p')) {
            if (r.classList.contains('slot')) continue
            // the one in the hand, until React has taken it out
            if (n!.id === g.id && r.getAttribute('data-i') === String(g.i)) continue
            const q = r.getBoundingClientRect()
            if (g.py > q.top + q.height / 2) at++
          }
        }
        const to = e?.querySelector('input') ? n!.id : null
        slot = { to, at }
        setOver((o) => (o && o.to === to && o.at === at ? o : { from: from.id, i: from.i, to, at }))
        return
      }
      const m = g, me = boxes.find((b) => b.id === m.id), e = el(m.id)
      if (!me || !e) return
      const others = boxes.filter((b) => b.id !== m.id), out = m.kind === 'card' && m.px < size.l && !isKid(m.id)   // a folder is moved in the sidebar itself
      // over the sidebar: the folder it would go to, and the card is only its name
      const row = out ? document.elementFromPoint(m.px, m.py)?.closest('[data-folder]') : null
      const dest = row ? row.getAttribute('data-folder') || null : undefined
      if (row !== hot) { hot?.classList.remove('drop'); hot = dest !== undefined && dest !== now.current.folder ? row! : null; hot?.classList.add('drop') }
      target = hot ? dest : undefined
      if (out === ghost.current!.hidden) { e.classList.toggle('out', out); now.current.act.drag(out ? m.id : null) }
      say(out ? titleOf(now.current.notes.find((n) => n.id === m.id)!) || 'Untitled' : null)

      let drift = false, coming = false
      if (m.kind === 'card' && !out) {
        // at the edge of the window the canvas moves along under the card
        const E = 56, pull = (p: number, a: number, z: number) => (p < a + E ? Math.min(1, (a + E - p) / E) : p > z - E ? -Math.min(1, (p - z + E) / E) : 0)
        const dx = pull(m.px, size.l, size.l + size.w) * 11, dy = pull(m.py, size.t, size.t + size.h) * 11
        if (dx || dy) {
          const v = bound({ ...look, x: look.x + dx, y: look.y + dy }, others.length ? others : boxes, size.w, size.h, 600)
          drift = v.x !== look.x || v.y !== look.y
          show(v)
        }
      }
      const raw = rawOf(m, me), wide = m.kind === 'size'
      if (wide) { raw.w = snap(raw, others, 8 / look.k, false, true).w; e.style.width = raw.w + 'px'; raw.h = e.offsetHeight }
      else {
        coming = hang.to(raw.x, raw.y, performance.now() - vel.t < 60 ? vel.vx : 0)
        at(m.id, hang.h.x, hang.h.y)
        if (!calm()) e.querySelector<HTMLElement>('.bd-in')!.style.transform = hang.turn
      }

      // cards make way as you go, once you are well over them, one move each; standing still settles it exactly
      const P = plan, still_ = performance.now() - vel.t > 70, slow = Math.hypot(vel.vx, vel.vy) < 1.3
      const ids = others.filter((o) => depth(raw, o) > (P?.ids.includes(o.id) ? 8 : 44)).map((o) => o.id)
      const news = P && (ids.join() !== P.ids.join() || others.some((o) => { const q = P.to.get(o.id); return q && depth(raw, q) > 44 }))
      if (wide || !P || (!drift && (still_ ? Math.hypot(raw.x - P.raw.x, raw.y - P.raw.y) > 6 || P.live : slow && news))) {
        const land = wide ? raw : snap(raw, others, 64, true)
        const live = !wide && !still_ ? { ids, not: (Math.abs(vel.vx) > Math.abs(vel.vy) ? (vel.vx > 0 ? 'r' : 'l') : vel.vy > 0 ? 'd' : 'u') as Dir } : undefined
        const r = push(land, others, dirs, live)
        dirs = r.dirs
        plan = { raw, land, ids, live: !!live, to: r.to }
      }
      for (const o of others) { const q = out ? o : plan!.to.get(o.id) ?? o; at(o.id, q.x, q.y) }
      if (drift || coming) ask()
    }
    const ask = () => { frame ||= requestAnimationFrame(draw) }

    let downs = [0, 0]
    const down = (e: PointerEvent) => {
      downs = [downs[1], e.timeStamp]
      if (e.button || e.ctrlKey || g || !look) return
      const t = e.target as HTMLElement
      if (t.closest('.bd-head button, .bd-zoom, .bd-back, input')) return
      still(); clearTimeout(rest)
      const base = { sx: e.clientX, sy: e.clientY, px: e.clientX, py: e.clientY, moved: false, ptr: e.pointerId }
      vel = { t: 0, x: e.clientX, y: e.clientY, vx: 0, vy: 0 }
      const card = t.closest<HTMLElement>('[data-card]'), id = card?.dataset.card, me = boxes.find((b) => b.id === id)
      if (!id || !me) { g = { ...base, kind: 'pan', x: look.x, y: look.y } } else {
        const p = inWorld(e.clientX, e.clientY), dot = t.closest('.bd-dot'), row = dot?.parentElement
        g = row ? { ...base, kind: 'point', id, i: +row.dataset.i!, text: row.querySelector<HTMLElement>('[data-raw]')!.dataset.raw!, row }
          : t.closest('.bd-grip') ? { ...base, kind: 'size', id, ox: p.x - me.w, oy: 0 }
          : { ...base, kind: 'card', id, ox: p.x - me.x, oy: p.y - me.y }
      }
      addEventListener('pointermove', moved); addEventListener('pointerup', up); addEventListener('pointercancel', cancel); addEventListener('keydown', esc)
    }
    const moved = (e: PointerEvent) => {
      if (!g || e.pointerId !== g.ptr) return
      g.px = e.clientX; g.py = e.clientY
      if (!g.moved) {
        if (Math.hypot(g.px - g.sx, g.py - g.sy) < 4) return
        g.moved = true
        ;(document.activeElement as HTMLElement | null)?.blur()
        host.current!.setPointerCapture(g.ptr)
        host.current!.classList.add('busy', g.kind)
        if (g.kind === 'card' || g.kind === 'size') {
          const e = el(g.id), b = boxes.find((a) => a.id === (g as { id: string }).id)
          e?.classList.remove('set'); e?.classList.add(g.kind === 'card' ? 'held' : 'sized')
          // it hangs from where it was taken
          if (b && g.kind === 'card') { hang = hung(b.x, b.y); e!.querySelector<HTMLElement>('.bd-in')!.style.transformOrigin = `${g.ox}px ${g.oy}px` }
        }
        plan = null; dirs = {}
      }
      const t = performance.now(), dt = vel.t ? Math.max(1, t - vel.t) : 16
      vel = { t, x: g.px, y: g.py, vx: vel.vx * 0.6 + (g.px - vel.x) / dt * 0.4, vy: vel.vy * 0.6 + (g.py - vel.y) / dt * 0.4 }
      ask()
      clearTimeout(wake); wake = window.setTimeout(ask, 80)
    }
    const end = () => {
      removeEventListener('pointermove', moved); removeEventListener('pointerup', up); removeEventListener('pointercancel', cancel); removeEventListener('keydown', esc)
      cancelAnimationFrame(frame); frame = 0; clearTimeout(wake)
      const was = g
      g = null; plan = null
      host.current?.classList.remove('busy', 'pan', 'card', 'size', 'point')
      if (was && 'id' in was) {
        const e = el(was.id)
        e?.classList.remove('held', 'sized', 'out')
        if (was.kind === 'card') e?.querySelector<HTMLElement>('.bd-in')?.style.removeProperty('transform')
      }
      if (!ghost.current?.hidden && was?.kind === 'card') now.current.act.drag(null)
      hot?.classList.remove('drop'); hot = null
      if (ghost.current) ghost.current.hidden = true
      return was
    }
    const cancel = () => { const was = end(); if (was?.moved) { setOver(null); if (was.kind === 'pan') calmDown(); else settle() } }
    // a menu is no click
    const menu = () => { if (g && !g.moved) end() }
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape' && g?.moved) { e.preventDefault(); cancel() } }
    const up = (e: PointerEvent) => {
      if (!g || e.pointerId !== g.ptr) return
      g.px = e.clientX; g.py = e.clientY
      if (frame) { cancelAnimationFrame(frame); draw() }
      const m = g, to = target, fast = performance.now() - vel.t < 70 ? vel : { vx: 0, vy: 0 }
      const { folder, act } = now.current
      if (!m.moved) {
        end()
        if (m.kind === 'point') finish(m.row, m.id, m.i, m.text)
        else if (m.kind === 'card') { if (isKid(m.id)) act.folder(m.id); else act.open(m.id) }
        return
      }
      if (m.kind === 'pan') { end(); fling(fast.vx, fast.vy); return }
      if (m.kind === 'point') { end(); if (slot.to) movePoint(m.id, m.i, m.text, slot.to, slot.at); setOver(null); return }
      const me = boxes.find((b) => b.id === m.id)!, others = boxes.filter((b) => b.id !== m.id)
      const out = !ghost.current!.hidden
      let land = rawOf(m, me)
      if (m.kind === 'size') land = { ...snap(land, others, 32, true, true) }
      else land = snap(land, others, 64, true)
      end()
      target = undefined
      if (out) { if (to !== undefined) move(m.id, to); settle(); return }
      if (m.kind === 'size') { const e = el(m.id)!; e.style.width = land.w + 'px'; land.h = e.offsetHeight }
      const { to: aside } = push(land, others, dirs)
      boxes = boxes.map((b) => (b.id === m.id ? land : aside.get(b.id) ?? b))
      // written before it is stored, so the card swings from the hand to its place
      if (m.kind === 'card') {
        world.current!.querySelector('.set')?.classList.remove('set'); el(m.id)?.classList.add('set')
        clearTimeout(setT); setT = window.setTimeout(() => world.current?.querySelector('.set')?.classList.remove('set'), 500)
      }
      for (const b of boxes) at(b.id, b.x, b.y)
      setBoard(folder, places())
    }
    const places = () => Object.fromEntries(boxes.map((b): [string, [number, number, number]] => [b.id, [Math.round(b.x), Math.round(b.y), Math.round(b.w)]]))

    const by = (f: number, px = size.w / 2, py = size.h / 2, pull = 1) => zoom(look!, boxes, size.w, size.h, look!.k * f, px, py, pull)
    const wheel = (e: WheelEvent) => {
      if (!look) return
      e.preventDefault()
      if (g?.moved) return
      still(); clearTimeout(rest)
      if (e.ctrlKey || e.metaKey) { show(by(Math.exp(-e.deltaY * 0.01), e.clientX - size.l, e.clientY - size.t, 0.12)); return }
      const u = e.deltaMode ? 16 : 1
      show(rub({ ...look, x: look.x - e.deltaX * u, y: look.y - e.deltaY * u }))
      rest = window.setTimeout(calmDown, 130)
    }
    // Safari, and the Mac app: a pinch comes as gestures and not as a wheel
    let pinch = 1
    const gesture = (e: Event) => {
      e.preventDefault()
      const s = (e as Event & { scale: number }).scale, at = e as Event & { clientX: number, clientY: number }
      if (e.type === 'gesturestart') { pinch = 1; still(); return }
      if (e.type === 'gesturechange' && look && s > 0) { show(by(s / pinch, at.clientX - size.l, at.clientY - size.t, 0.12)); pinch = s }
    }
    const twice = (e: MouseEvent) => {
      if ((e.target as HTMLElement).closest('[data-card], button')) return
      if (e.timeStamp - downs[0] > 1000) return   // the first of the two closed the note over it
      const p = inWorld(e.clientX, e.clientY), spot = (a: number) => Math.round(a / GAP) * GAP
      const all = places(), { act, folder } = now.current
      act.add(folder, (id) => setBoard(folder, { ...all, [id]: [spot(p.x - WIDE / 2), spot(p.y - 28), WIDE] }))
    }
    return {
      settle, home,
      /** Brought into sight, whole and clear of the title. */
      reveal: (id: string) => {
        const b = boxes.find((x) => x.id === id)
        if (!b || !look) return
        // zoomed in if its title could not be read as it is typed, around its middle
        const k = Math.max(look.k, 0.8), l = (b.x + b.w / 2) * look.k + look.x - b.w * k / 2, t = (b.y + b.h / 2) * look.k + look.y - b.h * k / 2
        const dx = Math.max(28 - l, Math.min(0, size.w - 28 - b.w * k - l)), dy = Math.max(HEAD - t, Math.min(0, size.h - 72 - b.h * k - t))
        if (dx || dy || k !== look.k) glide({ k, x: l + dx - b.x * k, y: t + dy - b.y * k })
      },
      step: (f: number) => glide(by(f)),
      tidy: () => { keepLook(key, null); look = null; host.current!.classList.add('glide'); setBoard(now.current.folder, null); clearTimeout(glideT); glideT = window.setTimeout(() => host.current?.classList.remove('glide'), 340) },
      listen: () => {
        const h = host.current!, ro = new ResizeObserver(() => { measure(); if (look && !g?.moved) { if (looks[key]) show(bound(look, boxes, size.w, size.h)); else show(fit(boxes, size.w, size.h), false) } })
        ro.observe(h)
        h.addEventListener('pointerdown', down); h.addEventListener('wheel', wheel, { passive: false }); h.addEventListener('dblclick', twice); h.addEventListener('contextmenu', menu)
        const pinches = ['gesturestart', 'gesturechange', 'gestureend']
        for (const p of pinches) h.addEventListener(p, gesture)
        // focus in a card below the edge would scroll the canvas's own box under it
        const pinned = () => { h.scrollTop = 0; h.scrollLeft = 0 }
        h.addEventListener('scroll', pinned)
        void document.fonts.ready.then(() => { if (host.current) settle() })
        // cards move only once they stand
        const r = requestAnimationFrame(() => requestAnimationFrame(() => h.classList.add('ready')))
        return () => {
          end(); ro.disconnect(); cancelAnimationFrame(r); cancelAnimationFrame(fly); clearTimeout(rest); clearTimeout(glideT)
          h.removeEventListener('pointerdown', down); h.removeEventListener('wheel', wheel); h.removeEventListener('dblclick', twice); h.removeEventListener('contextmenu', menu); h.removeEventListener('scroll', pinned)
          for (const p of pinches) h.removeEventListener(p, gesture)
        }
      },
    }
  })

  useLayoutEffect(() => on.settle(), [on, notes, kids, saved, over])
  useLayoutEffect(() => { if (naming) on.reveal(naming) }, [on, naming])
  useEffect(() => on.listen(), [on])
  useEffect(() => {
    const go = (e: Event) => now.current.act.open((e as CustomEvent<string>).detail)
    addEventListener('stash:card', go)
    return () => removeEventListener('stash:card', go)
  }, [])
  /* A canvas opens the same way every time, from another folder or another page: its cards lie a little closer together and spread to their places,
     those in the middle first, as the last canvas draws in and fades. */
  useLayoutEffect(() => {
    const h = host.current!, u = under.current!, old = left
    left = null
    // opened by New: its card is typed into at once, and the canvas is still on its way to it
    if (!calm() && !covered && !naming) {
      const r = h.getBoundingClientRect(), mx = r.left + r.width / 2, my = r.top + r.height / 2, wait = old ? 40 : 0
      const cards = [...u.querySelectorAll<HTMLElement>('.bd-in')].flatMap((e) => {
        const c = e.getBoundingClientRect(), x = mx - c.left - c.width / 2, y = my - c.top - c.height / 2
        return c.bottom > r.top && c.top < r.bottom && c.right > r.left && c.left < r.right ? [{ e, x, y, far: Math.hypot(x, y), k: c.width / e.offsetWidth }] : []
      }).sort((a, b) => a.far - b.far)
      cards.forEach(({ e, x, y, far, k }, i) => {
        const pull = Math.min(0.07, 30 / (far || 1)) / k, delay = wait + Math.min(i * 22, 130)   // many cards take no longer than a few
        e.animate([{ transform: `translate(${x * pull}px, ${y * pull}px) scale(0.97)` }, { transform: 'none' }], { duration: 460, delay, easing: 'cubic-bezier(0.16, 1, 0.3, 1)', fill: 'backwards' })
        e.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 200, delay, easing: 'ease-out', fill: 'backwards' })
      })
      h.querySelector('h1')!.animate([{ opacity: 0, transform: 'translateY(6px)' }, { opacity: 1, transform: 'none' }], { duration: 320, delay: wait, easing: EASE, fill: 'backwards' })
      if (old) { h.append(old); old.animate([{}, { opacity: 0, transform: 'scale(0.985)' }], { duration: 120, easing: 'ease-out', fill: 'forwards' }).onfinish = () => old.remove() }
    }
    return () => {
      const v = getState().view
      if (v.kind !== 'board' || v.folder === folder || calm()) return
      left = u.cloneNode(true) as HTMLElement
      left.inert = true; left.classList.add('bd-old')
      // as far as they had come in, when the next click is quicker than they are
      const now = u.querySelectorAll('.bd-in')
      left.querySelectorAll<HTMLElement>('.bd-in').forEach((e, i) => { const c = getComputedStyle(now[i]); if (c.opacity !== '1') e.style.opacity = c.opacity })
    }
  }, [folder]) // eslint-disable-line react-hooks/exhaustive-deps

  const name = folder ? doc.folders.find((f) => f.id === folder)?.name ?? '' : 'Inbox'
  return (
    <section ref={host} className="sheet board" aria-label={name} inert={covered}>
      <div ref={dots} className="bd-dots" aria-hidden="true" />
      <div ref={under} className="bd-under"><div ref={world} className="bd-world">
        {kids.map((f) => (
          <article key={f.id} className="bd-card" data-card={f.id} aria-label={'Folder ' + f.name}>
            <FolderCard name={f.name} color={f.color} notes={f.notes} open={() => act.folder(f.id)} />
          </article>
        ))}
        {notes.map((n) => (
          <article key={n.id} className="bd-card" data-card={n.id} data-away={open === n.id || undefined} aria-label={titleOf(n) || 'Untitled'} onContextMenu={(e) => { e.preventDefault(); act.menu(n.id, e.clientX, e.clientY) }}>
            <Card n={n} today={today} named={naming === n.id ? act.named : undefined} gone={over?.from === n.id ? over.i : null} slot={over?.to === n.id ? over.at : null} />
          </article>
        ))}
      </div></div>
      <header className="bd-head">
        <h1 className="one">{name}</h1>
        <button ref={tidy} type="button" className="btn" hidden onClick={on.tidy}><LayoutDashboard size={15} strokeWidth={1.5} aria-hidden="true" />Tidy up</button>
        <button type="button" className="btn" onClick={() => act.add(folder)}><Plus size={15} strokeWidth={1.5} aria-hidden="true" />New note</button>
      </header>
      {!notes.length && !kids.length && <div className="bd-none"><p>No notes here yet</p></div>}
      <div className="bd-zoom" role="group" aria-label="Zoom">
        <button type="button" aria-label="Smaller" onClick={() => on.step(0.8)}><Minus size={14} strokeWidth={1.75} aria-hidden="true" /></button>
        <button ref={label} type="button" title="Show everything" onClick={on.home} />
        <button type="button" aria-label="Larger" onClick={() => on.step(1.25)}><Plus size={14} strokeWidth={1.75} aria-hidden="true" /></button>
      </div>
      <button ref={back} type="button" className="bd-back" hidden onClick={on.home}>Back to your cards</button>
      <div ref={ghost} className="bd-ghost" hidden aria-hidden="true" />
    </section>
  )
})
