/**
 * The Graph page: every note a dot in its folder's colour, notes of a folder gathered together, a
 * [[link]] a line. Hover lights a note and its neighbours; a click opens a card with its links; a
 * drag pulls a note and its links come along on springs, settling back when let go.
 *
 * Positions never go through React: they live in a ref and are written straight onto the SVG each
 * frame, so the opening and a drag stay smooth however many notes there are. React draws the
 * structure and the states (lit, dim, selected), which change only on hover, click or filter.
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { layoutGraph, type Point } from '../lib/graph.ts'
import { factsOf, folderColor, folderPath, live, titleOf, type Doc, type State } from './store.ts'

const OPEN_MS = 1900
const clamp = (x: number) => Math.max(0, Math.min(1, x))
// a spring that overshoots a touch and settles: 0 → ~1.015 → 1
const spring = (x: number) => (x >= 1 ? 1 : 1 - Math.exp(-7 * x) * Math.cos(5 * x))
const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches
const ago = (t: number) => {
  const d = Math.floor((Date.now() - t) / 864e5)
  return d < 1 ? 'today' : d === 1 ? 'yesterday' : d < 7 ? `${d} days ago` : d < 30 ? `${Math.floor(d / 7)} week${d < 14 ? '' : 's'} ago` : new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
}

/** The notes, their links resolved to notes, and where each sits. Only rebuilt when a note, a
 *  folder or a link changes, not when a note's text does. */
function build(doc: Doc) {
  const notes = live(doc)
  const idx = new Map(notes.map((n, i) => [n.id, i]))
  // a [[title]] reaches every note with that title, as the note page's "Linked from" counts it
  const byTitle = new Map<string, number[]>()
  notes.forEach((n, i) => { const t = titleOf(n).toLowerCase(); if (t) byTitle.set(t, [...(byTitle.get(t) ?? []), i]) })
  const out = notes.map(() => new Set<number>()), inn = notes.map(() => new Set<number>())
  const seen = new Set<string>()
  const edges: [number, number][] = []
  notes.forEach((n, i) => {
    for (const l of factsOf(n).links) for (const j of byTitle.get(l) ?? []) {
      if (j === i) continue
      out[i].add(j); inn[j].add(i)
      const k = i < j ? `${i}:${j}` : `${j}:${i}`
      if (!seen.has(k)) { seen.add(k); edges.push([i, j]) }
    }
  })
  const known = new Set(doc.folders.map((f) => f.id))
  const group = (folder: string | null) => (folder && known.has(folder) ? folder : 'none')
  // only folders that hold notes (or whose sub-folders do) get a spot; No folder only when used
  const used = new Set(notes.map((n) => group(n.folder)))
  for (const f of doc.folders) if (used.has(f.id) && f.parent) used.add(f.parent)
  const groups = [...doc.folders.filter((f) => used.has(f.id)).map((f) => ({ id: f.id, parent: f.parent })), ...(used.has('none') ? [{ id: 'none', parent: null }] : [])]
  const layout = layoutGraph(notes.map((n) => ({ id: n.id, group: group(n.folder) })), edges, groups)
  // a line inside one folder (or a folder and its own sub-folder) takes the folder's colour
  const top = (g: string) => doc.folders.find((f) => f.id === g)?.parent ?? g
  const sameGroup = edges.map(([a, b]) => top(group(notes[a].folder)) === top(group(notes[b].folder)))
  return { notes, idx, edges, sameGroup, out, inn, deg: notes.map((_, i) => out[i].size + inn[i].size), group, used, ...layout }
}

export function GraphSheet({ s, onOpen }: { s: State, onOpen: (id: string) => void }) {
  const doc = s.doc
  const sig = live(doc).map((n) => `${n.id}/${n.folder}/${titleOf(n)}/${factsOf(n).links.join('|')}`).join('\n') + doc.folders.map((f) => f.id + f.parent).join()
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const g = useMemo(() => build(doc), [sig])
  // the frame loops outlive a render: they read the graph through this, never a stale copy
  const gRef = useRef(g)
  gRef.current = g
  const [hover, setHover] = useState<string | null>(null)
  const [sel, setSel] = useState<string | null>(null)
  const [focus, setFocus] = useState<string | null>(null)
  const [lonely, setLonely] = useState(false)
  const [drag, setDrag] = useState<string | null>(null)
  const [opening, setOpening] = useState(true)
  const [scale, setScale] = useState(1)

  const svg = useRef<SVGSVGElement>(null)
  const wrap = useRef<HTMLDivElement>(null)
  const nodeEls = useRef<(SVGGElement | null)[]>([])
  const lineEls = useRef<(SVGLineElement | null)[]>([])
  // where each dot is right now; `home` is where it rests
  const live$ = useRef<(Point & { vx: number, vy: number })[]>([])
  const grow = useRef<number[]>([])
  // the held note by id: a sync can rebuild the graph mid-drag and move every index
  const held = useRef<{ id: string, x: number, y: number, px: number, py: number, moved: boolean } | null>(null)
  const heldIndex = () => (held.current ? gRef.current.idx.get(held.current.id) : undefined)
  const shownIds = useRef<string[]>([]) // which note each entry of live$ belongs to
  const sim = useRef(0)
  const suppress = useRef(false)

  // the space is scaled to the sheet; dots and type are sized in screen pixels, so divide by it
  useLayoutEffect(() => {
    const el = wrap.current
    if (!el) return
    const fit = () => setScale(Math.min(el.clientWidth / g.w, el.clientHeight / g.h) || 1)
    fit()
    const ro = new ResizeObserver(fit)
    ro.observe(el)
    return () => ro.disconnect()
  }, [g.w, g.h])

  const place = () => {
    const g = gRef.current, P = live$.current
    nodeEls.current.forEach((el, i) => {
      if (!el || !P[i]) return
      const k = grow.current[i] ?? 1
      el.setAttribute('transform', `translate(${P[i].x.toFixed(1)} ${P[i].y.toFixed(1)})${k < 1 ? ` scale(${Math.max(0.001, k).toFixed(3)})` : ''}`)
    })
    g.edges.forEach(([a, b], i) => {
      const el = lineEls.current[i]
      if (!el || !P[a] || !P[b]) return
      el.setAttribute('x1', P[a].x.toFixed(1)); el.setAttribute('y1', P[a].y.toFixed(1))
      el.setAttribute('x2', P[b].x.toFixed(1)); el.setAttribute('y2', P[b].y.toFixed(1))
    })
  }

  /* The opening, on every visit: each dot blooms out of its folder's spot, a few ms after the one
     before. When the notes or links change while the page is open, dots already there spring to their
     new places from where they are, and new ones start at their folder's spot. */
  const prev = useRef<Map<string, Point>>(new Map())
  const opened = useRef(false) // the opening ran to its end; until then a fresh run starts it over
  useLayoutEffect(() => {
    const centreOf = (i: number) => g.centre.get(g.group(g.notes[i].folder)) ?? { x: g.w / 2, y: g.h / 2 }
    if (!opened.current && !reduced()) {
      live$.current = g.pos.map((_, i) => ({ ...centreOf(i), vx: 0, vy: 0 }))
      shownIds.current = g.notes.map((n) => n.id)
      grow.current = g.pos.map(() => 0)
      place()
      const start = performance.now()
      let raf = 0
      const frame = (now: number) => {
        const t = now - start
        g.pos.forEach((p, i) => {
          const k = clamp((t - 80 - Math.min(i, 40) * 26) / 1100), e = spring(k), c = centreOf(i)
          live$.current[i] = { x: c.x + (p.x - c.x) * e, y: c.y + (p.y - c.y) * e, vx: 0, vy: 0 }
          grow.current[i] = Math.min(1, e)
        })
        place()
        if (t < OPEN_MS) raf = requestAnimationFrame(frame)
        else { grow.current = []; opened.current = true; setOpening(false) }
      }
      raf = requestAnimationFrame(frame)
      prev.current = new Map(g.notes.map((n, i) => [n.id, g.pos[i]]))
      return () => cancelAnimationFrame(raf)
    }
    // from where each dot is right now (moving or held), else its last resting place, else its folder's spot
    const now = new Map(shownIds.current.map((id, i) => [id, live$.current[i]]))
    live$.current = g.pos.map((_, i) => {
      const id = g.notes[i].id, at = now.get(id)
      return at ? { ...at } : { ...(prev.current.get(id) ?? centreOf(i)), vx: 0, vy: 0 }
    })
    shownIds.current = g.notes.map((n) => n.id)
    grow.current = []
    prev.current = new Map(g.notes.map((n, i) => [n.id, g.pos[i]]))
    opened.current = true
    setOpening(false)
    run()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [g])
  // React redraws the structure on hover or a click; the positions are put back straight after
  useLayoutEffect(place)
  useEffect(() => () => cancelAnimationFrame(sim.current), [])

  /* The springs: each dot is pulled home, and toward where it sits relative to the dots it links to,
     so a held dot drags its links along and the rest settle back after. They run only while
     something moves. With Reduce motion on, dots jump to their place instead. */
  const step = () => {
    const g = gRef.current, P = live$.current, home = g.pos, h = heldIndex()
    const f = P.map((p, i) => ({ x: (home[i].x - p.x) * 0.016, y: (home[i].y - p.y) * 0.016 }))
    for (const [a, b] of g.edges) {
      const ex = (P[b].x - P[a].x) - (home[b].x - home[a].x), ey = (P[b].y - P[a].y) - (home[b].y - home[a].y)
      f[a].x += ex * 0.05; f[a].y += ey * 0.05; f[b].x -= ex * 0.05; f[b].y -= ey * 0.05
    }
    let moving = false
    P.forEach((p, i) => {
      if (i === h) return
      p.vx = (p.vx + f[i].x) * 0.85; p.vy = (p.vy + f[i].y) * 0.85
      p.x += p.vx; p.y += p.vy
      if (Math.abs(p.vx) + Math.abs(p.vy) > 0.02 || Math.hypot(p.x - home[i].x, p.y - home[i].y) > 0.3) moving = true
    })
    if (!moving && h === undefined) P.forEach((p, i) => { p.x = home[i].x; p.y = home[i].y; p.vx = p.vy = 0 })
    return moving
  }
  const run = () => {
    if (reduced()) {
      if (!held.current) live$.current.forEach((p, i) => { p.x = gRef.current.pos[i].x; p.y = gRef.current.pos[i].y })
      place()
      return
    }
    if (sim.current) return
    const tick = () => {
      const moving = step()
      place()
      sim.current = moving || held.current ? requestAnimationFrame(tick) : 0
    }
    sim.current = requestAnimationFrame(tick)
  }
  const toSpace = (e: React.PointerEvent) => {
    const m = svg.current?.getScreenCTM()
    return m ? new DOMPoint(e.clientX, e.clientY).matrixTransform(m.inverse()) : { x: 0, y: 0 }
  }
  const down = (i: number) => (e: React.PointerEvent) => {
    if (opening || e.button !== 0) return
    const p = toSpace(e), at = live$.current[i]
    suppress.current = false // a new press: whatever the last drag did is over
    held.current = { id: g.notes[i].id, x: at.x, y: at.y, px: p.x, py: p.y, moved: false }
    ;(e.currentTarget as Element).setPointerCapture(e.pointerId)
    setDrag(g.notes[i].id)
    run()
  }
  const move = (e: React.PointerEvent) => {
    const h = held.current, i = heldIndex()
    if (!h) return
    if (i === undefined) { up(); return } // the note went away while held
    const p = toSpace(e)
    if (Math.hypot(p.x - h.px, p.y - h.py) * scale > 4) h.moved = true
    const at = live$.current[i]
    at.x = Math.min(g.w - 20, Math.max(20, h.x + p.x - h.px)); at.y = Math.min(g.h - 20, Math.max(20, h.y + p.y - h.py)); at.vx = at.vy = 0
    if (reduced()) place()
  }
  const up = (e?: React.PointerEvent) => {
    const h = held.current
    if (!h) return
    suppress.current = h.moved && e?.type !== 'pointercancel' // a drag is not a click; a cancelled one gets no click to swallow
    held.current = null
    setDrag(null)
    run()
  }

  // what is lit: the hovered (or held) note and its neighbours; a folder chosen above
  const active = drag ?? hover ?? sel
  const ai = active ? g.idx.get(active) : undefined
  const near = ai === undefined ? null : new Set([ai, ...g.out[ai], ...g.inn[ai]])
  const tops = [...doc.folders.filter((f) => !f.parent && g.used.has(f.id)), ...(g.used.has('none') ? [{ id: 'none', name: 'No folder', parent: null }] : [])]
  const inFocus = (i: number) => {
    if (!focus) return true
    const gid = g.group(g.notes[i].folder)
    return gid === focus || doc.folders.find((f) => f.id === gid)?.parent === focus
  }
  // with no links at all, hiding unlinked notes would leave the page blank, so show them all
  const shown = (i: number) => lonely || g.deg[i] > 0 || g.edges.length === 0
  const count = g.notes.filter((_, i) => shown(i)).length
  /* names that always show: the dozen best-linked notes, fewer when the graph is drawn small (a phone)
     so they don't pile up. ponytail: the space stays landscape; turn it upright if phones get used for this */
  const named = new Set(g.deg.map((d, i) => [d, i]).filter(([d]) => d >= 2).sort((a, b) => b[0] - a[0]).slice(0, scale < 0.5 ? 4 : 12).map(([, i]) => i))
  const px = 1 / scale
  const fill = (i: number) => folderColor(doc, g.notes[i].folder) ?? 'var(--muted)'

  const si = sel ? g.idx.get(sel) : undefined
  const pick = (id: string) => { if (suppress.current) { suppress.current = false; return } setSel((x) => (x === id ? null : id)) }
  const ref = (i: number) => (
    <button key={i} type="button" className="lnk" onClick={() => setSel(g.notes[i].id)}>{titleOf(g.notes[i]) || 'Untitled'}</button>
  )

  return (
    <section className="sheet graph-sheet" aria-label="Graph">
      <div className="graph-head">
        <div className="graph-title"><h1>Graph</h1><span className="muted">{count} {count === 1 ? 'note' : 'notes'} · {g.edges.length} {g.edges.length === 1 ? 'link' : 'links'}</span></div>
        <div className="graph-chips" role="group" aria-label="Show one folder">
          <button type="button" className="gchip" aria-pressed={!focus} onClick={() => setFocus(null)}>All</button>
          {tops.map((f) => (
            <button key={f.id} type="button" className="gchip" aria-pressed={focus === f.id} onClick={() => setFocus(focus === f.id ? null : f.id)}>
              <i style={{ background: f.id === 'none' ? 'var(--muted)' : folderColor(doc, f.id) ?? 'var(--muted)' }} />{f.name}
            </button>
          ))}
        </div>
        <label className="graph-toggle"><input type="checkbox" checked={lonely} onChange={() => { setLonely(!lonely); setSel(null) }} />Notes without links</label>
      </div>
      <div className="graph-wrap" ref={wrap} onClick={() => setSel(null)}>
        {g.notes.length === 0 ? <p className="muted graph-empty">No notes yet.</p> : (
          <svg ref={svg} className={'graph' + (opening ? ' opening' : '')} viewBox={`0 0 ${g.w} ${g.h}`} role="group" aria-label="Notes and their links">
            <g>
              {g.edges.map(([a, b], i) => {
                const hot = near && (a === ai || b === ai)
                const dim = (near && !hot) || !inFocus(a) || !inFocus(b)
                return (
                  <line key={`${g.notes[a].id}-${g.notes[b].id}`} ref={(el) => { lineEls.current[i] = el }} vectorEffect="non-scaling-stroke"
                    className={'ge' + (hot ? ' hot' : dim ? ' dim' : g.sameGroup[i] ? '' : ' cross')}
                    style={{ stroke: hot ? undefined : g.sameGroup[i] ? fill(a) : undefined, animationDelay: `${500 + (g.sameGroup[i] ? 0 : 300) + Math.min(i, 60) * 12}ms` }} />
                )
              })}
            </g>
            <g>
              {g.notes.map((n, i) => {
                const r = Math.min(8 + g.deg[i] * 2.2, 22) / 2
                const lit = (!near || near.has(i)) && inFocus(i)
                const cls = ['gn', !shown(i) && 'gone', !lit && 'dim', i === ai && 'hov', near?.has(i) && i !== ai && 'near', n.id === sel && 'sel',
                  (i === ai || n.id === sel || (near ? near.has(i) : named.has(i))) && 'lab', g.deg[i] === 0 && 'alone'].filter(Boolean).join(' ')
                return (
                  <g key={n.id} ref={(el) => { nodeEls.current[i] = el }} className={cls} tabIndex={shown(i) ? 0 : -1} role="button" aria-label={titleOf(n) || 'Untitled'}
                    style={{ cursor: drag === n.id ? 'grabbing' : 'grab' }}
                    onClick={(e) => { e.stopPropagation(); pick(n.id) }}
                    onDoubleClick={() => onOpen(n.id)}
                    onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setSel(n.id) } }}
                    onFocus={() => setHover(n.id)} onBlur={() => setHover(null)}
                    onMouseEnter={() => setHover(n.id)} onMouseLeave={() => setHover(null)}
                    onPointerDown={down(i)} onPointerMove={move} onPointerUp={up} onPointerCancel={up}>
                    <circle r={(r + 8) * px} className="hit" />
                    <circle r={r * px} className="dot" style={{ fill: g.deg[i] ? fill(i) : undefined, strokeWidth: 2 * px }} />
                    <text y={(r + 15) * px} style={{ fontSize: 12 * px, strokeWidth: 3 * px }}>{titleOf(n) || 'Untitled'}</text>
                  </g>
                )
              })}
            </g>
          </svg>
        )}
        {si !== undefined && (
          <aside className="graph-card" aria-label="Selected note" onClick={(e) => e.stopPropagation()}>
            <div>
              <b>{titleOf(g.notes[si]) || 'Untitled'}</b>
              <small><i style={{ background: fill(si) }} />{folderPath(doc, g.notes[si].folder)} · edited {ago(doc.notes.find((n) => n.id === sel)?.edited ?? g.notes[si].edited)}</small>
            </div>
            {g.out[si].size > 0 && <div className="graph-refs"><span>Links to</span>{[...g.out[si]].map(ref)}</div>}
            {g.inn[si].size > 0 && <div className="graph-refs"><span>Linked from</span>{[...g.inn[si]].map(ref)}</div>}
            {g.deg[si] === 0 && <span className="muted">No links yet. Type [[ in another note to link it.</span>}
            <button type="button" className="btn primary" onClick={() => onOpen(g.notes[si].id)}>Open note</button>
          </aside>
        )}
        <p className="graph-hint">Click a dot for its links · drag it to pull them · double-click opens it</p>
      </div>
    </section>
  )
}
