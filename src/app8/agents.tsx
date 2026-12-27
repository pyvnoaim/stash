/* Agents: the Claude Code sessions open on this Mac, a creature each, its helpers around it. Mac app only: it reads
   what Claude Code keeps on this Mac (Stash.swift, Sessions) and nothing of it goes to the server. A click on a
   card goes to the session's window; answering happens there. */
import { memo, useEffect, useState, useSyncExternalStore } from 'react'
import { costOf, inOrder, lasted, looks, needYou, stepText, type Helper, type Session } from '../lib/agents.ts'
import { jumpTo, mac, notifying, restartApp, readSessions, type Notify } from './mac.ts'
import { setUi } from './store.ts'

/* One reader for the page and the sidebar's count. null: not read yet; 'old': an app from before this page. */
type Read = Session[] | 'old' | null
let now: Read = null, raw = '', timer = 0, reading = false
const subs = new Set<() => void>()
async function read() {
  // the first look at a long session can take seconds: one at a time
  if (reading || document.visibilityState !== 'visible') return
  reading = true
  const got = await readSessions().finally(() => { reading = false }), key = JSON.stringify(got)
  if (key === raw) return
  raw = key; now = got; subs.forEach((f) => f())
}
function subscribe(f: () => void) {
  subs.add(f)
  if (mac && !timer) { void read(); timer = window.setInterval(() => void read(), 3000) }
  return () => { subs.delete(f); if (!subs.size) { clearInterval(timer); timer = 0 } }
}
const useSessions = () => useSyncExternalStore(subscribe, () => now)
/** How many sessions wait for an answer, for the sidebar. */
export function useNeedYou() { const s = useSessions(); return Array.isArray(s) ? needYou(s) : 0 }

type Box = [x: number, y: number, w: number, h: number]
const Px = ({ c, r }: { c: string, r: Box[] }) => <>{r.map(([x, y, w, h]) => <rect key={`${x},${y}`} x={x} y={y} width={w} height={h} fill={c} />)}</>
const CLAY = '#d97757'

/** the creatures: a colour and what each wears */
const CAST: { color: string, wears: React.ReactNode }[] = [
  { color: '#8a55e0', wears: <><Px c="#6b5444" r={[[-24, -20, 48, 5], [-14, -32, 28, 12]]} /><Px c="#8a55e0" r={[[-14, -23, 28, 4]]} /></> },
  { color: '#6d7889', wears: <Px c="#7c2622" r={[[-15, -12, 12, 3], [-15, -1, 12, 3], [-15, -9, 3, 8], [-6, -9, 3, 8], [3, -12, 12, 3], [3, -1, 12, 3], [3, -9, 3, 8], [12, -9, 3, 8], [-3, -8, 6, 3]]} /> },
  { color: '#d9642b', wears: <><Px c="#f0b429" r={[[-25, -20, 50, 5], [-18, -31, 36, 11]]} /><Px c="#c98a12" r={[[-3, -35, 6, 15]]} /></> },
  { color: '#21935f', wears: <><Px c="#b9c2cc" r={[[-23, -24, 46, 14]]} /><Px c="#6cc6e0" r={[[-19, -21, 15, 8], [4, -21, 15, 8]]} /></> },
  { color: '#a9770f', wears: <Px c="#cfc7b6" r={[[-24, -24, 48, 9], [-28, -17, 9, 22], [19, -17, 9, 22], [-16, -30, 32, 7]]} /> },
  { color: '#3b74ea', wears: <><Px c="#2a4da8" r={[[-20, -30, 40, 10]]} /><Px c="#172f6b" r={[[-24, -20, 48, 5]]} /><Px c="#f0c419" r={[[-4, -29, 8, 8]]} /></> },
  { color: '#cb4596', wears: <Px c="#cb4596" r={[[-24, -21, 42, 6], [-20, -28, 32, 8], [-6, -33, 5, 5]]} /> },
  { color: '#12889a', wears: <Px c="#5c6675" r={[[-22, -25, 44, 5], [-27, -22, 6, 8], [21, -22, 6, 8], [-30, -14, 9, 14], [21, -14, 9, 14]]} /> },
]

const Creature = memo(function Creature({ n }: { n: number }) {
  return (
    <>
      <Px c={CLAY} r={[[-20, -15, 40, 25], [-27, -4, 7, 8], [-17, 10, 5, 8], [-8, 10, 5, 8], [3, 10, 5, 8], [12, 10, 5, 8]]} />
      <Px c="#1c1412" r={[[-12, -7, 4, 8], [8, -7, 4, 8]]} />
      <g className="ag-arm"><Px c={CLAY} r={[[20, -4, 7, 8]]} /></g>
      {CAST[n].wears}
    </>
  )
})
const TICKS = Array.from({ length: 60 }, (_, i) => <path key={i} d={`M0 ${i % 5 ? -88 : -93}V-82`} stroke="var(--c)" strokeWidth="2" transform={`rotate(${i * 6})`} />)

/** The session in the middle, up to eight helpers at work around it. */
const Ring = memo(function Ring({ n, state, helpers }: { n: number, state: Session['state'], helpers: Helper[] }) {
  const some = helpers.slice(0, 8)
  return (
    <svg className={`ag-ring ${state}`} viewBox="-230 -150 460 300" aria-hidden="true">
      {some.map((h, i) => {
        // spread along a wide oval, the first one on the right
        const a = (i / some.length) * Math.PI * 2, x = Math.cos(a) * 178, y = Math.sin(a) * 112
        return (
          <g key={h.id}>
            <line x1={x * 0.5} y1={y * 0.5} x2={x} y2={y} className="ag-beam" />
            <g transform={`translate(${x} ${y})`}><circle r="32" className="ag-disc" /><g transform="scale(.72)"><g className="ag-bob" style={{ animationDelay: `${i * -170}ms` }}><Creature n={(n + 1 + i) % CAST.length} /></g></g></g>
          </g>
        )
      })}
      <circle r="96" className="ag-halo" />
      <g className="ag-ticks">{TICKS}</g>
      <circle r="74" className="ag-disc main" />
      <g transform="translate(0 4) scale(1.7)"><g className="ag-bob"><Creature n={n} /></g></g>
      {state === 'waiting' && <g transform="translate(-58 -56)"><circle r="19" fill="var(--fg)" /><text y="8" className="ag-q">?</text></g>}
    </svg>
  )
})

const WORDS = { waiting: 'Needs you', busy: 'Working', idle: 'Your turn' }
const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' })
const clock = (t: number) => new Date(t).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', hour12: false })

function Card({ s, n, at, money }: { s: Session, n: number, at: number, money: boolean }) {
  const steps = [...s.steps].reverse(), cost = money ? costOf(s.used) : null
  return (
    <article className={`ag-card ${s.state}`} style={{ '--c': CAST[n].color } as React.CSSProperties}>
      <Ring n={n} state={s.state} helpers={s.helpers} />
      <div className="ag-t"><h2 className="one"><button type="button" title="Go to its window" onClick={() => void jumpTo(s.id)}>{s.project}</button></h2><span className="ag-state">{WORDS[s.state]}{s.since > 0 && <> · {lasted(at - s.since)}</>}</span></div>
      {s.name && <p className="muted one" title={s.name}>{s.name}</p>}
      {s.helpers.length > 0 && <p className="ag-help"><b>{s.helpers.length === 1 ? '1 helper' : `${s.helpers.length} helpers`}</b> {s.helpers.map((h) => h.what || h.type).join(', ')}</p>}
      <ol>
        {steps.map((x, i) => <li key={`${x.t}${i}${x.what}`}><time>{x.t ? clock(x.t) : ''}</time><span className="one">{stepText(x)}</span></li>)}
        {!steps.length && <li className="muted">Nothing done yet.</li>}
      </ol>
      {!!cost && <p className="ag-cost" title="What its tokens would cost on the API, its helpers' too. On a plan you pay the plan.">≈ {usd.format(cost)} at API prices</p>}
    </article>
  )
}

/** Settings' part for this page (Mac app only). An app from before it shows nothing here. */
export function AgentsSetting({ cost }: { cost: boolean }) {
  const [n, setN] = useState<Notify | null>(null)
  useEffect(() => { void notifying().then(setN) }, [])
  if (!n) return null
  const set = (p: Parameters<typeof notifying>[0]) => void notifying(p).then((v) => v && setN(v))
  const pick = <T,>(label: string, at: T, of: [T, string][], go: (v: T) => void) => (
    <div className="seg" role="group" aria-label={label}>
      {of.map(([v, text]) => <button key={text} type="button" aria-pressed={at === v} className={at === v ? 'on' : ''} onClick={() => go(v)}>{text}</button>)}
    </div>
  )
  const onOff: [boolean, string][] = [[true, 'On'], [false, 'Off']]
  return (
    <section>
      <h2>Agents</h2>
      <div className="group ag-set">
        {n.denied && <div className="srow"><div className="lbl">Notifications are off for Stash<small>Allow them in System Settings, under Notifications, or nothing below is shown.</small></div></div>}
        <div className="srow"><div className="lbl">Notify when a session needs you<small>A question or a permission it waits for, unless its window is in front.</small></div>{pick('Notify when a session needs you', n.needs, onOff, (needs) => set({ needs }))}</div>
        <div className="srow"><div className="lbl">Notify when a session is done<small>Always, or only when it worked for at least this long.</small></div>{pick('Notify when a session is done', n.done, [[0, 'Always'], [1, '1 min'], [5, '5 min'], [-1, 'Never']], (done) => set({ done }))}</div>
        <div className="srow"><div className="lbl">Sound<small>Only when a session needs you. Done is always silent.</small></div>{pick('Sound', n.sound, onOff, (sound) => set({ sound }))}</div>
        <div className="srow"><div className="lbl">Show cost<small>What a session's tokens would cost at API prices. On a plan you pay the plan.</small></div>{pick('Show cost', cost, onOff, (v) => setUi({ cost: v }))}</div>
      </div>
    </section>
  )
}

export function AgentsSheet({ cost }: { cost: boolean }) {
  const got = useSessions()
  const [at, setAt] = useState(() => Date.now())
  useEffect(() => { const t = setInterval(() => setAt(Date.now()), 1000); return () => clearInterval(t) }, [])
  if (!Array.isArray(got) || !got.length) {
    return <section className="sheet" aria-label="Agents"><div className="plain"><div><h1>Agents</h1>
      <p>{got === null ? 'Looking for sessions…' : got === 'old' ? 'This needs the newest Mac app. Restart Stash to get it, and once more if this still shows.' : 'No Claude Code session is open on this Mac. Start one and it shows here.'}</p>
      {got === 'old' && <button type="button" className="btn" style={{ marginTop: 16 }} onClick={restartApp}>Restart</button>}</div></div></section>
  }
  const list = inOrder(got), look = looks(got.map((s) => s.project), CAST.length)
  const count = (k: Session['state']) => got.filter((s) => s.state === k).length
  const costs = got.map((s) => costOf(s.used)), total = costs.includes(null) ? 0 : costs.reduce<number>((n, c) => n + c!, 0)
  const facts = [count('waiting') && `${count('waiting')} ${count('waiting') === 1 ? 'needs' : 'need'} you`, count('busy') && `${count('busy')} working`, count('idle') && `${count('idle')} done, your turn`, cost && got.length > 1 && total > 0 && `≈ ${usd.format(total)} in all`].filter(Boolean)
  return (
    <section className="sheet" aria-label="Agents"><div className="sheet-scroll scroll"><div className="ag">
      <div><h1>Agents</h1><p className="muted">{facts.join(' · ')}</p></div>
      <div className="ag-cards">{list.map((s) => <Card key={s.id} s={s} n={look.get(s.project)!} at={at} money={cost} />)}</div>
    </div></div></section>
  )
}
