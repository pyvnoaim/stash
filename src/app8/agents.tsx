/* Agents: the Claude Code sessions open on this Mac. A wheel of eight creatures, one for each kind of work, lit while a
   session does it; beside it everything they did, under it the last hour. Mac app only: it reads what Claude Code keeps on
   this Mac (Stash.swift, Sessions) and nothing of it goes to the server. Answering happens in the session's own window. */
import { memo, useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { ClipboardList, FlaskConical, Globe, Hammer, Package, Plug, Search, Users, type LucideIcon } from 'lucide-react'
import { allSteps, costOf, inOrder, lasted, minutes, needYou, nowOf, ROLES, stepText, tokens, type Role, type Session } from '../lib/agents.ts'
import { jumpTo, mac, restartApp, readSessions, readSpent } from './mac.ts'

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
// the first count reads a whole week: whoever asks meanwhile gets the same one
let counting: ReturnType<typeof readSpent> | null = null
const spentNow = () => (counting ??= readSpent().finally(() => { counting = null }))
const useSessions = () => useSyncExternalStore(subscribe, () => now)
const never = () => () => {}
/** How many sessions wait for an answer, for the sidebar; with Agents switched off nothing is read. */
export function useNeedYou(on: boolean) { const s = useSyncExternalStore(on ? subscribe : never, () => now); return on && Array.isArray(s) ? needYou(s) : 0 }

type Box = [x: number, y: number, w: number, h: number]
export const Px = ({ c, r }: { c: string, r: Box[] }) => <>{r.map(([x, y, w, h]) => <rect key={`${x},${y}`} x={x} y={y} width={w} height={h} fill={c} />)}</>
const CLAY = '#d97757'

/** the creatures: what each is called, its colour, its badge and what it wears */
export type Cast<K extends string = string> = Record<K, { name: string, color: string, icon: LucideIcon, wears: React.ReactNode }>
const CAST: Cast<Role> = {
  explorer: { name: 'Explorer', color: '#8a55e0', icon: Search, wears: <><Px c="#6b5444" r={[[-24, -20, 48, 5], [-14, -32, 28, 12]]} /><Px c="#8a55e0" r={[[-14, -23, 28, 4]]} /></> },
  planner: { name: 'Planner', color: '#6d7889', icon: ClipboardList, wears: <Px c="#7c2622" r={[[-15, -12, 12, 3], [-15, -1, 12, 3], [-15, -9, 3, 8], [-6, -9, 3, 8], [3, -12, 12, 3], [3, -1, 12, 3], [3, -9, 3, 8], [12, -9, 3, 8], [-3, -8, 6, 3]]} /> },
  builder: { name: 'Builder', color: '#d9642b', icon: Hammer, wears: <><Px c="#f0b429" r={[[-25, -20, 50, 5], [-18, -31, 36, 11]]} /><Px c="#c98a12" r={[[-3, -35, 6, 15]]} /></> },
  tester: { name: 'Tester', color: '#21935f', icon: FlaskConical, wears: <><Px c="#b9c2cc" r={[[-23, -24, 46, 14]]} /><Px c="#6cc6e0" r={[[-19, -21, 15, 8], [4, -21, 15, 8]]} /></> },
  researcher: { name: 'Researcher', color: '#a9770f', icon: Globe, wears: <Px c="#cfc7b6" r={[[-24, -24, 48, 9], [-28, -17, 9, 22], [19, -17, 9, 22], [-16, -30, 32, 7]]} /> },
  operator: { name: 'Operator', color: '#3b74ea', icon: Plug, wears: <><Px c="#2a4da8" r={[[-20, -30, 40, 10]]} /><Px c="#172f6b" r={[[-24, -20, 48, 5]]} /><Px c="#f0c419" r={[[-4, -29, 8, 8]]} /></> },
  helper: { name: 'Helper', color: '#cb4596', icon: Users, wears: <Px c="#cb4596" r={[[-24, -21, 42, 6], [-20, -28, 32, 8], [-6, -33, 5, 5]]} /> },
  shipper: { name: 'Shipper', color: '#12889a', icon: Package, wears: <Px c="#5c6675" r={[[-22, -25, 44, 5], [-27, -22, 6, 8], [21, -22, 6, 8], [-30, -14, 9, 14], [21, -14, 9, 14]]} /> },
}

/** The bare one, in the middle, wears nothing. */
export const Creature = memo(function Creature({ wears }: { wears?: React.ReactNode }) {
  return (
    <>
      <Px c={CLAY} r={[[-20, -15, 40, 25], [-27, -4, 7, 8], [-17, 10, 5, 8], [-8, 10, 5, 8], [3, 10, 5, 8], [12, 10, 5, 8]]} />
      <Px c="#1c1412" r={[[-12, -7, 4, 8], [8, -7, 4, 8]]} />
      <g className="ag-arm"><Px c={CLAY} r={[[20, -4, 7, 8]]} /></g>
      {wears}
    </>
  )
})
const Face = ({ r }: { r?: Role }) => <svg viewBox="-34 -38 68 62" aria-hidden="true"><Creature wears={r && CAST[r].wears} /></svg>
const TICKS = Array.from({ length: 60 }, (_, i) => <path key={i} d={`M0 ${i % 5 ? -104 : -109}V-98`} transform={`rotate(${i * 6})`} />)

/** `pick`: the one whose steps the log shows, `onPick` with null for all. `lit`: whose turn it is; `ask`: a question is open, so the planner waves; `share`: how many of the sessions work. The Bot page turns it with its own `cast`. */
export const Wheel = memo(function Wheel({ cast = CAST, lit, ask, share, label, pick, onPick }: { cast?: Cast, lit: string, ask?: boolean, share: number, label: string, pick: string | null, onPick: (r: string | null) => void }) {
  const on = lit.split(' '), roles = Object.keys(cast), mine = cast === CAST
  return (
    <svg className={'ag-wheel' + (lit ? ' live' : '') + (pick ? ' picked' : '')} viewBox="-282 -300 564 604" role="group" aria-label={on[0] ? `At work: ${on.map((r) => cast[r].name).join(', ')}` : 'Nobody is at work'}>
      {/* an arm grows from the ring to whoever works, from the ring's colour into theirs, and light glides along it; nobody at work, no line */}
      <clipPath id="ag-gap"><rect x="94" y="-3" width="84" height="6" /></clipPath>
      <linearGradient id="ag-light"><stop stopColor="var(--fg)" stopOpacity="0" /><stop offset="0.7" stopColor="var(--fg)" stopOpacity="0.6" /><stop offset="1" stopColor="var(--fg)" stopOpacity="0" /></linearGradient>
      <circle r="272" className="ag-wash" />
      <circle r="218" className="ag-orbit" />
      {roles.map((r, i) => <g key={r} transform={`rotate(${i * 45 - 90})`} className={'ag-beam' + (on.includes(r) ? ' on' : '')} style={{ '--c': cast[r].color } as React.CSSProperties}>
        <linearGradient id={`ag-to-${r}`}><stop className="ag-from" /><stop offset="0.75" stopColor="var(--c)" /></linearGradient>
        <g className="ag-arm-out" clipPath="url(#ag-gap)"><rect x="94" y="-3" width="84" height="6" fill={`url(#ag-to-${r})`} /><rect x="50" y="-3" width="44" height="6" fill="url(#ag-light)" className="ag-run" /></g>
      </g>)}
      <circle r="112" className="ag-glow" />
      <g className="ag-ticks">{TICKS}</g>
      <circle r="90" className="ag-hub" />
      <circle r="90" className="ag-share" pathLength="100" strokeDasharray={`${share * 100} 101`} transform="rotate(-90)" />
      <g transform="translate(0 -8) scale(2.1)"><g className="ag-lead"><Creature /></g></g>
      <text y="62" className="ag-hubname">{label}</text>
      {roles.map((r, i) => {
        const a = (i / 8) * Math.PI * 2 - Math.PI / 2, { name, color, icon: I, wears } = cast[r]
        return (
          <g key={r} transform={`translate(${Math.cos(a) * 218} ${Math.sin(a) * 218})`} style={{ '--c': color } as React.CSSProperties}>
            <g className={'ag-node' + (on.includes(r) ? ' on' : '') + (ask && r === 'planner' ? ' ask' : '')} role="button" tabIndex={0} aria-pressed={pick === r} aria-label={mine ? `Only what ${name} did` : `What the ${name} does`}
              onClick={() => onPick(pick === r ? null : r)} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onPick(pick === r ? null : r) } }}>
              <circle r="62" className="ag-halo" /><circle r="46" className="ag-disc" /><g className="ag-fig"><Creature wears={wears} /></g>
              <g transform="translate(35 29)"><circle r="16" className="ag-badge" /><I x={-9} y={-9} size={18} color="#fff" strokeWidth={2.2} /></g>
              {ask && r === 'planner' && <g transform="translate(-35 -33)"><circle r="17" fill="var(--fg)" /><text y="7" className="ag-q">?</text></g>}
              <text y={i === 0 ? -58 : 70}>{name}</text>
            </g>
          </g>
        )
      })}
    </svg>
  )
})

const WORDS = { waiting: 'Needs you', busy: 'Working', idle: 'Your turn' }
const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' })
const clock = (t: number) => new Date(t).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', hour12: false })

/** A session's hour: a column of pixels a minute, one for each step, on a dotted ground. */
const Skyline = ({ mins, busy }: { mins: Role[][], busy: boolean }) => (
  <svg className={'ag-sky' + (busy ? ' live' : '')} viewBox="0 0 600 60" aria-hidden="true">
    {mins.map((m, x) => m.length
      ? <g key={x}>{m.map((r, y) => <rect key={y} x={x * 10 + 1} y={51 - y * 10} width="8" height="8" rx="1.5" fill={CAST[r].color} />)}</g>
      : <rect key={x} x={x * 10 + 3.5} y="55.5" width="3" height="3" rx="1" className="ag-rest" />)}
  </svg>
)

export function AgentsSheet({ cost }: { cost: boolean }) {
  const got = useSessions()
  const [at, setAt] = useState(() => Date.now())
  useEffect(() => { const t = setInterval(() => setAt(Date.now()), 1000); return () => clearInterval(t) }, [])
  // one session on its own: its work on the wheel, its steps in the log
  const [only, setOnly] = useState<string | null>(null)
  const list = useMemo(() => (Array.isArray(got) ? inOrder(got) : []), [got])
  const picked = list.find((s) => s.id === only), seen = useMemo(() => (picked ? [picked] : list), [picked, list])
  // one creature on its own: only its steps in the log
  const [role, setRole] = useState<Role | null>(null)
  const all = useMemo(() => allSteps(seen), [seen]), did = (role ? all.filter((x) => x.role === role) : all).slice(0, 120)
  const [spent, setSpent] = useState<Awaited<ReturnType<typeof readSpent>>>(null)
  useEffect(() => {
    if (!cost) return
    const look = () => { if (document.visibilityState === 'visible') void spentNow().then((s) => { if (s) setSpent(s) }) }
    look(); const t = setInterval(look, 30_000)
    return () => clearInterval(t)
  }, [cost])
  if (!Array.isArray(got) || !got.length) {
    return <section className="sheet" aria-label="Agents"><div className="plain"><div><h1>Agents</h1>
      <p>{got === null ? 'Looking for sessions…' : got === 'old' ? 'This needs the newest Mac app. Restart Stash to get it, and once more if this still shows.' : 'No Claude Code session is open on this Mac. Start one and it shows here.'}</p>
      {got === 'old' && <button type="button" className="btn" style={{ marginTop: 16 }} onClick={restartApp}>Restart</button>}</div></div></section>
  }
  const busy = seen.filter((s) => s.state === 'busy'), ask = list.filter((s) => s.state === 'waiting')
  const helpers = seen.flatMap((s) => s.helpers), costs = seen.map((s) => costOf(s.used)), total = costs.includes(null) ? null : costs.reduce<number>((n, c) => n + c!, 0)
  const lit = [...new Set([...seen.map(nowOf), helpers.length ? 'helper' : null])].filter(Boolean).join(' ')
  // the headline: what is being done now, else the last thing that was
  const top = all.find((x) => x.s.state === 'busy') ?? all[0], hour = list.map((s) => ({ s, mins: minutes(s, at) }))
  const names = seen.length === 1 ? seen[0].project : seen.length === 2 ? `${seen[0].project} and ${seen[1].project}` : `${seen.length} sessions`
  return (
    <section className="sheet" aria-label="Agents"><div className="sheet-scroll scroll"><div className="ag">
      {ask.map((s) => (
        <div key={s.id} className="ag-ask" role="status">
          <span className="ag-node ask"><Face r="planner" /></span>
          <div><b>{s.project} needs you</b><p>{s.ask ? s.ask : s.steps.length ? stepText(s.steps[s.steps.length - 1]) : s.name}{s.since > 0 && ` · ${lasted(at - s.since)}`}</p></div>
          <button type="button" onClick={() => void jumpTo(s.id)}>Go to its window</button>
        </div>
      ))}
      <header className="ag-head">
        <div><h1>Agents</h1><p className="muted one">{names}{picked?.name && ` · ${picked.name}`}</p></div>
        <dl>
          {cost && !!total && <div className="big"><dt title="What the tokens would cost on the API, helpers' too. On a plan you pay the plan.">Open sessions, at API prices</dt><dd>{usd.format(total)}</dd></div>}
          {cost && spent && ([['Today', spent.today], ['This week', spent.week]] as const).map(([name, used]) => {
            const c = costOf(used)
            return c !== null && <div key={name}><dt title="Everything Claude Code did on this Mac, closed sessions too, at API prices.">{name}</dt><dd>{usd.format(c)}</dd></div>
          })}
          <div><dt>Tokens</dt><dd>{tokens(seen)}</dd></div>
          <div><dt>Helpers</dt><dd>{helpers.length}</dd></div>
        </dl>
      </header>
      <div className="ag-two">
        <section className="ag-box" aria-label="Who is working">
          <div className="ag-bar"><h2>Who is working</h2><span>{busy.length ? `${busy.length} of ${seen.length} at work` : seen.some((s) => s.state === 'waiting') ? 'Waiting for you' : 'All done, your turn'}</span></div>
          <Wheel lit={lit} ask={seen.some((s) => s.state === 'waiting')} share={busy.length / seen.length} label={picked?.project ?? 'Claude'} pick={role} onPick={setRole as (r: string | null) => void} />
          {top && <div className="ag-now"><div key={top.key}><Face r={top.role} /><p><b className="one" title={stepText(top)}>{stepText(top)}</b><small>{top.s.state === 'busy' ? `${CAST[top.role].name} is on it, ${top.s.project}` : `The last step in ${top.s.project}`}</small></p></div></div>}
          {helpers.length > 0 && <p className="ag-help"><b>{helpers.length === 1 ? '1 helper' : `${helpers.length} helpers`}</b> {helpers.map((h) => h.what || h.type).join(', ')}</p>}
        </section>
        <section className="ag-box ag-logs" aria-label="Everything they did">
          <div className="ag-bar"><h2>{role ? `What ${CAST[role].name} did${picked ? ` in ${picked.project}` : ''}` : picked ? `What ${picked.project} did` : 'Everything they did'}</h2>{(picked || role) && <button type="button" className="btn" onClick={() => { setOnly(null); setRole(null) }}>Show all</button>}</div>
          <ol className="scroll" tabIndex={0} aria-label="Newest first">
            {did.map((x) => <li key={x.key}><time>{x.t ? clock(x.t) : ''}</time><i style={{ background: CAST[x.role].color }}>{CAST[x.role].name}</i><span><span title={stepText(x)}>{stepText(x)}</span><small>{x.s.project}</small></span></li>)}
            {!did.length && <li className="muted">{role ? 'Nothing lately.' : 'Nothing done yet.'}</li>}
          </ol>
        </section>
      </div>
      <section className="ag-box" aria-label="The last hour">
        <div className="ag-bar"><h2>The last hour</h2><ul className="ag-key">{ROLES.filter((r) => hour.some((x) => x.mins.some((m) => m.includes(r)))).map((r) => <li key={r} style={{ '--c': CAST[r].color } as React.CSSProperties}>{CAST[r].name}</li>)}</ul></div>
        {hour.map(({ s, mins }) => (
          <div key={s.id} className={'ag-lane ' + s.state}>
            <button type="button" className="ag-pick" aria-pressed={only === s.id} title={only === s.id ? 'Show all' : `Only ${s.project}`} onClick={() => setOnly(only === s.id ? null : s.id)}>
              <span className={'ag-who' + (s.state === 'waiting' ? ' ask' : '')}><Face r={nowOf(s) ?? undefined} /></span><span><b className="one">{s.project}</b><small className="one">{WORDS[s.state]}{s.since > 0 && ` · ${lasted(at - s.since)}`}</small></span></button>
            <Skyline key={s.id} mins={mins} busy={s.state === 'busy'} />
            <button type="button" className="btn" onClick={() => void jumpTo(s.id)}>Open window</button>
          </div>
        ))}
        <div className="ag-lane ag-times" aria-hidden="true"><span /><div>{[60, 45, 30, 15, 0].map((m) => <span key={m}>{m ? clock(at - m * 60_000) : 'Now'}</span>)}</div><span className="btn">Open window</span></div>
      </section>
    </div></div></section>
  )
}
