/** Subscriptions: one page with three looks at the same list. Month is a calendar of what is charged when,
 *  Costs what each takes out of the income, Year the next twelve months. */
import { useEffect, useRef, useState } from 'react'
import {
  BookOpen, Car, ChevronLeft, ChevronRight, Cloud, Code, CreditCard, Dumbbell, Gamepad2, Globe, HeartPulse, House, Mail, MessageCircle, Music, Play, Plus, Server,
  ShoppingBag, Smartphone, Sparkles, TrainFront, TrendingUp, Umbrella, Users, Wallet, Wifi, Zap, type LucideIcon,
} from 'lucide-react'
import { slides } from './motion.ts'
import { CYCLES, monthlyCost, nextCharge } from '../lib/core.ts'
import { logoOf } from '../lib/logos.ts'
import { addMonths, anchorOn, chargesIn, daysIn, kindOf, sumOf, type Charge, type SubKind } from '../lib/subs.ts'
import { addSub, removeSub, TODAY, updateSub, type State, type Sub } from './store.ts'

/** The picture and the hue of each kind of subscription, for one without a logo. A name nothing fits gets a card, in a hue of its own. */
const LOOK: Record<SubKind, [LucideIcon, number]> = {
  income: [Wallet, 130], car: [Car, 28], health: [HeartPulse, 5], cover: [Umbrella, 270], saving: [TrendingUp, 255], address: [Mail, 85], home: [House, 60], power: [Zap, 95],
  net: [Wifi, 320], phone: [Smartphone, 200], ai: [Sparkles, 50], music: [Music, 145], video: [Play, 20], cloud: [Cloud, 235], server: [Server, 300], domain: [Globe, 350],
  chat: [MessageCircle, 280], gym: [Dumbbell, 155], shop: [ShoppingBag, 70], game: [Gamepad2, 170], read: [BookOpen, 110], travel: [TrainFront, 220], code: [Code, 265],
  family: [Users, 340], other: [CreditCard, 0],
}
const lookOf = (x: Sub): { pic: (size?: number) => React.ReactNode, color: string } => {
  const logo = x.kind === 'income' ? null : logoOf(x.name)
  if (logo) return { color: logo.color, pic: (size) => <svg viewBox="0 0 24 24" width={size} height={size} fill={logo.dark ? '#000' : '#fff'}><path d={logo.path} /></svg> }
  const kind = x.kind === 'income' ? 'income' : kindOf(x.name)
  const [I, own] = LOOK[kind]
  const hue = kind === 'other' ? [...x.name].reduce((n, c) => (n * 31 + c.charCodeAt(0)) % 360, 7) : own
  return { pic: (size) => <I size={size} strokeWidth={2} />, color: `oklch(57% ${kind === 'income' ? 0.03 : 0.15} ${hue})` }
}

const exact = new Intl.NumberFormat(undefined, { style: 'currency', currency: 'EUR', trailingZeroDisplay: 'stripIfInteger' })
const round = new Intl.NumberFormat(undefined, { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 })
const day = (iso: string, o: Intl.DateTimeFormatOptions) => new Date(iso + 'T12:00:00').toLocaleDateString(undefined, o)
const monthName = (m: string, o: Intl.DateTimeFormatOptions = { month: 'long' }) => day(m + '-01', o)
const EVERY: Record<Sub['cycle'], string> = { weekly: 'week', monthly: 'month', quarterly: 'quarter', yearly: 'year' }
const cap = (s: string) => s[0].toUpperCase() + s.slice(1)

/** The square with a subscription's picture; grey once its day has passed. */
function Tile({ x, past, small, more, style }: { x: Sub, past?: boolean, small?: boolean, more?: number, style?: React.CSSProperties }) {
  const { pic, color } = lookOf(x)
  return <span aria-hidden="true" className={'stile' + (past || more ? ' past' : '') + (small ? ' small' : '')} style={{ ...(!past && !more && { background: color }), ...style }}>{more ? '+' + more : pic(small ? 15 : 19)}</span>
}

/** One subscription being changed, or a new one (`sub` null). It is kept as a draft and saved once, on Done, Enter or
 *  leaving, so "up from" names the price it really had. Its day is picked on the calendar (`onPlace`). */
function SubEdit({ sub, onClose, onPlace }: { sub: Sub | null, onClose: () => void, onPlace: (id: string) => void }) {
  const from = useRef(sub)
  const [d, setD] = useState({ kind: sub?.kind ?? 'expense' as Sub['kind'], name: sub?.name ?? '', cost: sub?.cost ? String(sub.cost) : '', cycle: sub?.cycle ?? 'monthly' as Sub['cycle'] })
  const draft = useRef<typeof d | null>(d)
  if (draft.current) draft.current = d
  const save = useRef(() => {
    const now = draft.current, was = from.current
    if (!now) return
    const next = { ...now, name: now.name.trim() || was?.name || '', cost: Math.max(0, Number(now.cost) || 0) }
    if (!was) { if (next.name) from.current = addSub({ ...next, due: null }); return }
    // only what was changed here: the rest may have moved on another device
    const p = Object.fromEntries(Object.entries(next).filter(([k, v]) => v !== was[k as keyof Sub])) as Partial<Sub>
    if (Object.keys(p).length) { updateSub(was.id, p); from.current = { ...was, ...p } }
  }).current
  useEffect(() => {
    const hide = () => save()
    // before sync's own listener, which sends what is there when the window goes. Not when it is only hidden:
    // someone looking up the price in another tab is not done
    addEventListener('beforeunload', hide, true)
    return () => { removeEventListener('beforeunload', hide, true); save() }
  }, [save])
  // Enter and Esc need the focus in here
  const form = useRef<HTMLFormElement>(null)
  useEffect(() => {
    if (!form.current?.contains(document.activeElement)) form.current?.focus({ preventScroll: true })
    form.current?.scrollIntoView({ block: 'nearest' })
  }, [])
  const drop = () => { draft.current = null; onClose() }
  return (
    <form ref={form} tabIndex={-1} noValidate className="sedit" onSubmit={(e) => { e.preventDefault(); onClose() }}
      onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); drop() } else if (e.key === 'Enter' && e.target === e.currentTarget) onClose() }}>
      {!sub && (
        <div ref={slides} className="seg" role="group" aria-label="Which way the money goes">
          {(['expense', 'income'] as const).map((k) => <button key={k} type="button" aria-pressed={d.kind === k} className={d.kind === k ? 'on' : ''} onClick={() => setD({ ...d, kind: k })}>{k === 'expense' ? 'Goes out' : 'Comes in'}</button>)}
        </div>
      )}
      <div className="sfields">
        <label>Name<input autoFocus={!sub?.name} value={d.name} placeholder={d.kind === 'expense' ? 'Netflix' : 'Salary'} onChange={(e) => setD({ ...d, name: e.target.value })} /></label>
        <label>Price<input type="number" inputMode="decimal" step="0.01" min="0" value={d.cost} placeholder="0.00" onChange={(e) => setD({ ...d, cost: e.target.value })} /></label>
      </div>
      <div ref={slides} className="seg" role="group" aria-label="Every">
        {CYCLES.map((c) => <button key={c} type="button" aria-pressed={d.cycle === c} className={d.cycle === c ? 'on' : ''} onClick={() => setD({ ...d, cycle: c })}>{cap(EVERY[c])}</button>)}
      </div>
      <div className="sacts">
        <button type="button" className="btn" disabled={!d.name.trim() && !sub} onClick={() => { save(); if (from.current) onPlace(from.current.id) }}>{sub?.due ? 'Move day' : 'Pick a day'}</button>
        <button type="button" className="btn del" onClick={() => { if (from.current) removeSub(from.current.id); drop() }}>{sub ? 'Delete' : 'Cancel'}</button>
        <button type="submit" className="btn">Done</button>
      </div>
    </form>
  )
}

export function SubsSheet({ s }: { s: State }) {
  const [view, setView] = useState<'month' | 'costs' | 'year'>('month')
  const [open, setOpen] = useState<string | null>(null)
  // the open one as it was when it was opened: its day may change on another device meanwhile, and its row must not
  // go to another place, which would close the box on a half-typed price
  const [held, setHeld] = useState<Sub | null>(null)
  // the one whose day is being picked: the next click on the calendar is its day
  const [placing, setPlacing] = useState<string | null>(null)
  const today = TODAY()
  const subs = open && held ? s.doc.subs.map((x) => (x.id === held.id ? { ...x, due: held.due, cycle: held.cycle } : x)) : s.doc.subs
  const [at, setAt] = useState({ month: today.slice(0, 7), dir: 0 })
  const [picked, setPicked] = useState<string | null>(null)
  const go = (month: string) => { setAt({ month, dir: month < at.month ? -1 : 1 }); setPicked(null); setOpen(null) }
  // subscriptions left out for a moment, to see the month without them; nothing is stored
  const [off, setOff] = useState<string[]>([])

  const avg = (list: Sub[]) => list.reduce((n, x) => n + monthlyCost(x), 0)
  const expenses = subs.filter((x) => x.kind === 'expense'), income = Math.round(avg(subs.filter((x) => x.kind === 'income')))
  const out = Math.round(avg(expenses.filter((x) => !off.includes(x.id))))
  const outAll = Math.round(avg(expenses))

  let total: string, caption: string
  const all = chargesIn(subs, at.month), goesOut = (l: Charge[]) => l.filter((c) => c.sub.kind === 'expense')
  const now = at.month === today.slice(0, 7)
  const year = Array.from({ length: 12 }, (_, i) => { const month = addMonths(today.slice(0, 7), i), list = goesOut(chargesIn(subs, month)); return { month, list, sum: sumOf(list) } })
  if (view === 'costs') {
    const saved = avg(expenses.filter((x) => off.includes(x.id))) * 12
    const what = !income ? 'goes out in an average month' : out > income ? 'more goes out than comes in, in an average month' : 'left in an average month'
    total = round.format(income ? Math.abs(income - out) : out)
    caption = what + (saved ? `, ${round.format(saved)} saved a year` : '')
  } else if (view === 'year') {
    const top = year.reduce((a, b) => (b.sum > a.sum ? b : a))
    total = round.format(year.reduce((n, m) => n + m.sum, 0))
    caption = `from ${monthName(year[0].month)} to ${monthName(year[11].month)}` + (top.sum ? `, ${monthName(top.month)} costs the most` : '')
  } else {
    const here = picked ? all.filter((c) => c.day === picked) : all
    const due = goesOut(here).filter((c) => c.day >= today), paid = goesOut(here).filter((c) => c.day < today)
    if (picked) {
      const only = !goesOut(here).length && here.length > 0
      total = (only ? '+' : '') + exact.format(sumOf(only ? here : goesOut(here)))
      caption = 'on ' + day(picked, { day: 'numeric', month: 'long' })
    } else {
      total = exact.format(sumOf(due.length ? due : paid))
      caption = now && due.length ? 'left to pay this month' + (paid.length ? `, ${exact.format(sumOf(paid))} is done` : '')
        : (due.length || !paid.length ? 'to pay in ' : 'charged in ') + monthName(at.month, { month: 'long', year: 'numeric' })
    }
  }

  return (
    <section className="sheet" aria-label="Subscriptions"><div className="sheet-scroll scroll">
      <div className="subs">
        <header className="shead">
          <div>
            <h1>{total}</h1>
            <p aria-live="polite">{caption}</p>
          </div>
          <div ref={slides} className="seg" role="group" aria-label="View">
            {(['month', 'costs', 'year'] as const).map((v) => <button key={v} type="button" aria-pressed={view === v} className={view === v ? 'on' : ''} onClick={() => { setView(v); setOpen(null); setPlacing(null) }}>{cap(v)}</button>)}
          </div>
          <button type="button" className="btn sadd" onClick={() => { setView('month'); setPicked(null); setPlacing(null); setHeld(null); setOpen('new') }}><Plus size={16} aria-hidden="true" />Add</button>
        </header>
        {view === 'month' && <Month {...{ subs, all, today, at, go, picked, setPicked, open, setOpen, setHeld, placing, setPlacing }}
          foot={income > 0 && outAll > income ? <>In an average month {round.format(outAll)} goes out, <b>{round.format(outAll - income)}</b> more than the {round.format(income)} that comes in.</> : income > 0 ? <>In an average month {round.format(outAll)} goes out and <b>{round.format(income - outAll)}</b> of your {round.format(income)} is left.</> : outAll > 0 ? <>In an average month {round.format(outAll)} goes out.</> : null} />}
        {view === 'costs' && <Costs {...{ expenses, income, out, off, setOff }} />}
        {view === 'year' && <Year year={year} missing={expenses.filter((x) => !x.due)} onOpen={(m) => { go(m); setView('month') }} />}
      </div>
    </div></section>
  )
}

function Month({ subs, all, today, at, go, picked, setPicked, open, setOpen, setHeld, placing, setPlacing, foot }: {
  subs: Sub[], all: Charge[], today: string, at: { month: string, dir: number }, go: (month: string) => void,
  picked: string | null, setPicked: (d: string | null) => void, open: string | null, setOpen: (id: string | null) => void,
  setHeld: (x: Sub) => void, placing: string | null, setPlacing: (id: string | null) => void, foot: React.ReactNode,
}) {
  const [past, setPast] = useState(false)
  const moving = subs.find((x) => x.id === placing)
  const pad = useRef<HTMLDivElement>(null)
  const place = (id: string) => { setOpen(null); setPicked(null); setPlacing(id); pad.current?.scrollIntoView({ block: 'nearest' }) }
  const { month } = at
  const lead = (new Date(month + '-01T12:00:00').getDay() + 6) % 7, n = daysIn(month)
  const cells = Array.from({ length: Math.ceil((lead + n) / 7) * 7 }, (_, i) => {
    const d = new Date(month + '-01T12:00:00'); d.setDate(1 - lead + i)
    return d.toLocaleDateString('sv')
  })
  const click = (d: string) => {
    if (moving) {
      const due = anchorOn(moving, d, today)
      updateSub(moving.id, { due }); setPlacing(null); setPicked(d)
    } else setPicked(picked === d ? null : d)
    setOpen(null)
  }
  const row = (x: Sub, on?: string) => {
    const key = x.id + (on ?? ''), is = open === key, gone = !!on && on < today
    const when = on ? day(on, { weekday: 'short', day: 'numeric', month: 'short' }) + (x.cycle === 'monthly' ? '' : x.cycle === 'yearly' ? ', once a year' : `, every ${EVERY[x.cycle]}`) : `Every ${EVERY[x.cycle]}`
    return (
      <div key={key} className={'sub1' + (is ? ' open' : '') + (gone ? ' past' : '')}>
        <button type="button" className="sline" aria-expanded={is} onClick={() => { setPlacing(null); setHeld(x); setOpen(is ? null : key) }}>
          <Tile x={x} past={gone} />
          <span className="swho"><b>{x.name || 'Untitled'}</b><small>{when}{x.was !== undefined && x.was < x.cost && `, up from ${exact.format(x.was)}`}</small></span>
          <span className="scost">{x.kind === 'income' && '+'}{exact.format(x.cost)}</span>
        </button>
        {is && <SubEdit sub={x} onClose={() => setOpen(null)} onPlace={place} />}
      </div>
    )
  }
  const ahead = all.filter((c) => c.day >= today), gone = all.filter((c) => c.day < today)
  const none = subs.filter((x) => !x.due)
  // on this month's page, also those it has nothing of: a yearly one can be found without knowing its month
  const later = month !== today.slice(0, 7) ? [] : subs.filter((x) => x.due && !all.some((c) => c.sub.id === x.id))
    .flatMap((sub) => { const next = nextCharge(sub, today); return next ? [{ sub, day: next }] : [] }).sort((a, b) => a.day.localeCompare(b.day))
  const here = all.filter((c) => c.day === picked)
  const rows = (l: Charge[]) => l.map((c) => row(c.sub, c.day))
  return (
    <div className="smonth">
      <section aria-label="Calendar" className="spad" ref={pad}>
        <div className="spage">
          <div className="spagehead">
            <h2>{monthName(month)} <span>{month.slice(0, 4)}</span></h2>
            {month !== today.slice(0, 7) && <button type="button" className="icon stoday" onClick={() => go(today.slice(0, 7))}>Today</button>}
            <button type="button" className="icon" aria-label="Previous month" onClick={() => go(addMonths(month, -1))}><ChevronLeft size={19} aria-hidden="true" /></button>
            <button type="button" className="icon" aria-label="Next month" onClick={() => go(addMonths(month, 1))}><ChevronRight size={19} aria-hidden="true" /></button>
          </div>
          {moving && (
            <div role="status" className="splacing"><span>Click the day “{moving.name || 'Untitled'}” is {moving.kind === 'income' ? 'paid' : 'charged'}</span>
              {moving.due && <button type="button" className="btn" onClick={() => { updateSub(moving.id, { due: null }); setPlacing(null) }}>No day</button>}
              <button type="button" className="btn" onClick={() => setPlacing(null)}>Cancel</button></div>
          )}
          <div className="snames" aria-hidden="true">{['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((d) => <span key={d}>{d}</span>)}</div>
          <div key={month} className="sgrid" style={{ '--from': `${at.dir * 18}px` } as React.CSSProperties}>
            {cells.map((d) => {
              if (d.slice(0, 7) !== month) return <span key={d} className="sday out" aria-hidden="true">{+d.slice(8)}</span>
              const l = all.filter((c) => c.day === d), gone = d < today, two = l.length > 1
              const on = picked === d || l.some((c) => open === c.sub.id + c.day)
              return (
                <button key={d} type="button" className={'sday' + (gone ? ' past' : '') + (d === today ? ' now' : '') + (on ? ' on' : '')} aria-pressed={on} aria-current={d === today ? 'date' : undefined}
                  aria-label={day(d, { day: 'numeric', month: 'long' }) + (l.length ? ': ' + l.map((c) => `${c.sub.name} ${exact.format(c.sub.cost)}`).join(', ') : '')} onClick={() => click(d)}>
                  {l.length ? (
                    <span className={'stiles' + (two ? ' two' : '')}>
                      {l.slice(0, 2).map((c, i) => <Tile key={c.sub.id + i} x={c.sub} past={gone} small={two} more={i === 1 && l.length > 2 ? l.length - 1 : 0}
                        style={{ rotate: gone ? undefined : `${(c.sub.id.charCodeAt(0) + c.sub.id.charCodeAt(1)) % 7 - 3}deg` }} />)}
                      <i>{+d.slice(8)}</i>
                    </span>
                  ) : <i>{+d.slice(8)}</i>}
                </button>
              )
            })}
          </div>
        </div>
      </section>
      <section aria-label="Charges" className="scharges">
        {open === 'new' && <div className="sub1 open"><SubEdit sub={null} onClose={() => setOpen(null)} onPlace={place} /></div>}
        {picked ? (
          <div>
            <h3>{day(picked, { weekday: 'long', day: 'numeric', month: 'long' })}</h3>
            {here.length ? rows(here) : <p className="muted">Nothing is charged on this day.</p>}
            <button type="button" className="btn" style={{ marginTop: 14 }} onClick={() => { setPicked(null); setOpen(null) }}>Show the whole month</button>
          </div>
        ) : <>
          {(ahead.length > 0 || !gone.length) && <div><h3>{month === today.slice(0, 7) ? 'Coming up' : 'In ' + monthName(month)}</h3>{ahead.length ? rows(ahead) : <p className="muted">Nothing is charged this month.</p>}</div>}
          {later.length > 0 && <div><h3>Later</h3>{rows(later)}</div>}
          {none.length > 0 && <div><h3>Not on the calendar yet</h3>{none.map((x) => row(x))}</div>}
          {gone.length > 0 && (
            <div>
              <button type="button" className="sfold" aria-expanded={past} onClick={() => { setPast(!past); setOpen(null) }}><ChevronRight size={15} aria-hidden="true" /><span>{gone.length} already charged</span><span>{exact.format(sumOf(gone.filter((c) => c.sub.kind === 'expense')))}</span></button>
              {past && rows(gone)}
            </div>
          )}
        </>}
        {foot && <p className="sfoot">{foot}</p>}
      </section>
    </div>
  )
}

function Costs({ expenses, income, out, off, setOff }: { expenses: Sub[], income: number, out: number, off: string[], setOff: (ids: string[]) => void }) {
  const list = [...expenses].sort((a, b) => monthlyCost(b) - monthlyCost(a)), top = Math.max(1, ...list.map(monthlyCost))
  const on = list.filter((x) => !off.includes(x.id) && x.cost > 0), whole = Math.max(income, out, 1)
  if (!list.length) return <p className="muted">No subscriptions yet.</p>
  return (
    <section aria-label="Costs" className="scosts">
      <div>
        <div className="sbar" role="img" aria-label={income ? `${round.format(out)} of ${round.format(income)} goes out` : `${round.format(out)} goes out`}>
          {on.map((x) => { const { pic, color } = lookOf(x); return <span key={x.id} title={x.name} style={{ flexGrow: monthlyCost(x), background: color }}>{monthlyCost(x) / whole > 0.04 && pic()}</span> })}
          {income > out && <span className="yours" style={{ flexGrow: income - out }}>Yours</span>}
        </div>
        <div className="sbarfoot"><span>{round.format(out)} goes out</span>{income > 0 && <span>{round.format(income)} comes in</span>}</div>
      </div>
      <div>
        <div className="shint"><span>Click one to see the month without it</span>{off.length > 0 && <button type="button" className="btn" onClick={() => setOff([])}>Put all back</button>}</div>
        {list.map((x) => {
          const gone = off.includes(x.id)
          return (
            <button key={x.id} type="button" className={'sline scut' + (gone ? ' off' : '')} aria-pressed={gone} onClick={() => setOff(gone ? off.filter((i) => i !== x.id) : [...off, x.id])}>
              <Tile x={x} past={gone} />
              <span className="swho"><b>{x.name || 'Untitled'}</b><small>{round.format(monthlyCost(x) * 12)} a year</small></span>
              <span className="strack" aria-hidden="true"><i style={{ width: `${Math.max(1.5, monthlyCost(x) / top * 100)}%`, background: gone ? undefined : lookOf(x).color }} /></span>
              <span className="scost">{exact.format(monthlyCost(x))}</span>
            </button>
          )
        })}
      </div>
    </section>
  )
}

function Year({ year, missing, onOpen }: { year: { month: string, list: Charge[], sum: number }[], missing: Sub[], onOpen: (month: string) => void }) {
  const [sel, setSel] = useState(0)
  const max = Math.max(1, ...year.map((m) => m.sum)), cur = year[sel]
  const rare = (c: Charge) => c.sub.cycle === 'yearly' || c.sub.cycle === 'quarterly'
  return (
    <section aria-label="Year" className="syear">
      <div className="scroll scols"><div>
        {year.map((m, i) => {
          const big = m.list.filter(rare), h = (n: number) => n / max * 250
          return (
            <button key={m.month} type="button" aria-pressed={i === sel} aria-label={`${monthName(m.month, { month: 'long', year: 'numeric' })}, ${round.format(m.sum)}`} className={'scol' + (i === sel ? ' on' : '')} onClick={() => setSel(i)}>
              <span>{round.format(m.sum)}</span>
              <span className="sstack" aria-hidden="true">
                {big.map((c) => { const { pic, color } = lookOf(c.sub); return <i key={c.sub.id + c.day} style={{ height: h(c.sub.cost), background: color }}>{h(c.sub.cost) > 22 && pic(17)}</i> })}
                <i style={{ height: h(m.sum - sumOf(big)) }} />
              </span>
              <span>{monthName(m.month, { month: 'short' })}</span>
            </button>
          )
        })}
      </div></div>
      {missing.length > 0 && <p className="muted smissing">Not counted, because no day is set: {missing.map((x) => x.name || 'Untitled').join(', ')}.</p>}
      <div>
        <div className="syearhead"><h2>{monthName(cur.month, { month: 'long', year: 'numeric' })} <span>{exact.format(cur.sum)}</span></h2><button type="button" className="btn" onClick={() => onOpen(cur.month)}>Show on the calendar</button></div>
        <div className="syearlist">
          {[...cur.list].sort((a, b) => +rare(b) - +rare(a)).map((c) => (
            <div key={c.sub.id + c.day} className="sline"><Tile x={c.sub} /><span className="swho"><b>{c.sub.name || 'Untitled'}</b><small>{day(c.day, { weekday: 'short', day: 'numeric', month: 'short' })}{c.sub.cycle === 'yearly' && ', once a year'}</small></span><span className="scost">{exact.format(c.sub.cost)}</span></div>
          ))}
        </div>
      </div>
    </section>
  )
}
