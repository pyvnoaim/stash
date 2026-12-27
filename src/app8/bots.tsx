/* Bots: the owner's paper trading bots (~/dev/hyperevo), read through /api/bots. Every bot is a
   character card: a face for its mood, HP for its money (it dies under $50), and a terminal strip
   with its open trade or what it is waiting for. Closed lists finished trades, the log every move. */
import { useEffect, useMemo, useState } from 'react'
import { ChevronDown } from 'lucide-react'
import { sides, censusProgress, ENOUGH, LIVE_TRADES, perTrade, shelfProgress, verdict, warning } from '../lib/bots'
import type { Census, Progress, Shelf } from '../lib/bots'

type Pos = { side: number, entry: string, stop: string, since: number, upnl: number, size: number }
type Bot = {
  id: number, team?: 'slow' | 'fast', parent: number | null, gen: number, strategy: string, born: number, alive: boolean,
  market: string, tf: string, risk: number, pos: Pos | null, pnl: number, trades: number, hist?: number[], money?: number,
  avg?: number, last?: number | null, thought?: string | null, reason?: string, died?: number,
}
type Closed = { bot: number, market: string, side: number, open: number, close: number, entry: number, exit: number, pnl: number, reason: string }
type Feed = { t: number, kind: 'open' | 'close' | 'birth' | 'death', bot: number, detail: string }
type Data = { updated: number, prices?: number, bots: Bot[], trades: number, pnl: Record<string, [number, number][]>, feed: Feed[], closed?: Closed[], experiments?: { twinshelf?: Shelf, census?: Census } }

/** Whether this account has bots: the sidebar shows the page only then (the server 404s for everyone else).
    Asked again whenever signing in or out changes `auth`; offline keeps the last answer. */
export function useHasBots(auth: unknown) {
  const [ok, setOk] = useState(false)
  useEffect(() => {
    let live = true
    // 502 is the owner's route with the bots down: still theirs
    void fetch('/api/bots', { cache: 'no-store' }).then((r) => r.ok || r.status === 502, () => null)
      .then((v) => { if (live && v !== null) setOk(v) })
    return () => { live = false }
  }, [auth])
  return ok
}

const NAMES: Record<string, string> = { trend: 'Trend', meanrev: 'Mean reversion', breakout: 'Breakout', funding: 'Funding', scanner: 'Scanner', random: 'Random (control)' }
const DEATHS: Record<string, string> = { broke: 'lost half its money', inactive: 'stopped trading', neg_expectancy: 'lost on average', cap: 'was pushed out by a better bot', worse_than_random: 'did no better than random', retired: 'traded a timeframe the team dropped' }
const REASONS: Record<string, string> = { tp: 'hit target', stop: 'hit stop', flip: 'turned around', rotate: 'rotated', death: 'bot died', halt: 'coin halted', end: 'ended' }
const SORTS = { win: 'Biggest win', loss: 'Biggest loss', hp: 'Lowest HP', trades: 'Most trades', new: 'Newest', old: 'Oldest' }
type Sort = keyof typeof SORTS
type Tab = 'alive' | 'trading' | 'dead' | 'closed'

const color = (s: string) => `var(--bt-${s})`
const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' })
const signed = (v: number) => (v > 0.004 ? '+' : v < -0.004 ? '−' : '') + usd.format(Math.abs(v))
const tone = (v: number) => (v > 0.004 ? 'up' : v < -0.004 ? 'down' : '')
const clock = (t: number) => new Date(t).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', hour12: false })
const secs = (t: number) => new Date(t).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false })
const day = (t: number) => new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })
/** exact length: 35m, 1h 25m, 2d 4h */
const span = (ms: number) => {
  const m = Math.max(0, Math.round(ms / 6e4)), h = Math.floor(m / 60), d = Math.floor(h / 24)
  return d >= 2 ? `${d}d ${h % 24}h` : h ? `${h}h${m % 60 ? ` ${m % 60}m` : ''}` : `${m}m`
}
/** same bot, same name, forever */
function botName(id: number) {
  const C = 'bdfgklmnprstvz', V = 'aeiou'
  let h = (id * 2654435761) >>> 0
  const pick = (s: string) => { const ch = s[h % s.length]; h = Math.floor(h / s.length) ^ (h >>> 7); return ch }
  return pick(C).toUpperCase() + pick(V) + pick(C) + pick(V) + (h % 3 ? '' : pick(C))
}
const money = (b: Bot) => b.money ?? 100 + b.pnl
/** a bot dies at $50, so $100 is full and $50 is zero */
const hp = (b: Bot) => Math.max(0, Math.min(100, Math.round((money(b) - 50) * 2)))
const tag = (b: Bot) => (b.team === 'fast' ? `#F${b.id - 100000}` : `#${b.id}`)
/** the bots date everything by the start of a candle, but act at its end */
const step = (b?: Bot) => (b?.team === 'fast' ? 3e5 : 36e5)
function face(b: Bot) {
  if (!b.alive) return '[x_x]'
  if (hp(b) < 30) return '[>_<]'
  if (b.pos) return b.pos.upnl > 0 ? '[^_^]' : '[o_o]'
  if (b.pnl >= 10) return '[$_$]'
  if (b.pnl <= -5) return '[;_;]'
  return '[-_-]'
}
/** onGone: this account has no bots (a page restored after another account used this browser). */
export function BotsSheet({ onGone }: { onGone: () => void }) {
  const [data, setData] = useState<Data & { at: number } | null>(null)
  const [down, setDown] = useState(false)
  const [tab, setTab] = useState<Tab>('alive')
  const [team, setTeam] = useState<'all' | 'slow' | 'fast'>('all')
  const [strat, setStrat] = useState('')
  const [sort, setSort] = useState<Sort>('win')
  const [focus, setFocus] = useState<number | null>(null)
  useEffect(() => {
    let live = true
    const load = () => fetch('/api/bots', { cache: 'no-store' })
      .then((r) => { if (r.status === 404 || r.status === 401) { onGone(); throw new Error('gone') } return r.ok ? r.json() : Promise.reject(new Error(String(r.status))) })
      .then((d: Data) => { if (live) { setData({ ...d, at: Date.now() }); setDown(false) } }, () => live && setDown(true))
    void load()
    // open trades are repriced every 15 seconds; a hidden tab skips the turn
    const t = setInterval(() => { if (document.visibilityState === 'visible') void load() }, 15_000)
    return () => { live = false; clearInterval(t) }
  }, [onGone])
  const byId = useMemo(() => new Map((data?.bots ?? []).map((b) => [b.id, b])), [data])
  if (!data) {
    return <section className="sheet" aria-label="Bots"><div className="plain"><div><h1>Bots</h1>
      <p>{down ? 'The bots are not answering. Stash keeps trying.' : 'Loading the bots…'}</p></div></div></section>
  }
  const now = data.updated, x = data.experiments
  // prices come every 15 seconds: ten minutes without one, and the bots are stuck though their page answers
  const fresh = Math.max(data.prices ?? 0, now), stale = data.at - fresh > 6e5
  const scores = { slow: perTrade(data.bots, 'slow'), fast: perTrade(data.bots, 'fast') }
  const alive = data.bots.filter((b) => b.alive), trading = alive.filter((b) => b.pos)
  // live, from every bot the team ever had (the dead with their final money), not the hourly snapshot
  const teamPnl = (t: string) => data.bots.filter((b) => (b.team ?? 'slow') === t).reduce((s, b) => s + b.pnl, 0)
  const total = teamPnl('slow') + teamPnl('fast')
  const rand = scores.fast.get('random'), bar = rand && rand.n >= ENOUGH ? rand.avg : null
  const inTrades = trading.reduce((s, b) => s + (b.pos?.size ?? 0), 0)
  const side = sides(alive)
  const fits = (b: Bot) => (team === 'all' || (b.team ?? 'slow') === team) && (!strat || b.strategy === strat)
  const order: Record<Sort, (a: Bot, b: Bot) => number> = {
    win: (a, b) => b.pnl - a.pnl, loss: (a, b) => a.pnl - b.pnl, hp: (a, b) => hp(a) - hp(b),
    trades: (a, b) => b.trades - a.trades, new: (a, b) => b.born - a.born, old: (a, b) => a.born - b.born,
  }
  const bots = data.bots.filter((b) => fits(b) && (tab === 'dead' ? !b.alive : b.alive && (tab === 'alive' || b.pos))).sort(order[sort]).slice(0, 150)
  const tabs: [Tab, string, number][] = [['alive', 'Alive', alive.length], ['trading', 'Trading', trading.length], ['dead', 'Dead', data.bots.length - alive.length], ['closed', 'Closed', data.trades]]
  return (
    <section className="sheet" aria-label="Bots"><div className="sheet-scroll scroll"><div className="bt">
      <div className="subs-head">
        <div>
          <h1>Bots</h1>
          <p className="subs-total"><b className={tone(total)}>{signed(total)}</b> since the start · {usd.format(alive.reduce((s, b) => s + money(b), 0))} paper money · {usd.format(inTrades)} in trades</p>
        </div>
        <span className={'bt-updated ' + (down || stale ? 'down' : 'muted')}>{down || stale ? '' : 'Paper money on real Hyperliquid prices · '}{down ? 'The bots are not answering right now' : stale ? `No new prices since ${day(fresh) === day(data.at) ? '' : day(fresh) + ', '}${clock(fresh)}. The bots may be stuck.` : `prices ${data.prices && data.prices > now ? secs(data.prices) : clock(now)}`}</span>
      </div>
      {alive.length > 0 && <section className="group bt-sides" aria-label="Living bots in plus and in minus">
        <div>
          <span><b className={side.up.n ? 'up' : ''}>{side.up.n} in plus</b><small>{signed(side.up.sum)} together</small></span>
          {side.even > 0 && <span><b className="muted">{side.even} at zero</b><small>No trade yet, or even</small></span>}
          <span><b className={side.down.n ? 'down' : ''}>{side.down.n} in minus</b><small>{signed(side.down.sum)} together</small></span>
        </div>
        <i aria-hidden="true">{([[side.up.n, '--bt-up'], [side.even, '--line'], [side.down.n, '--red']] as const).map(([n, c]) => n > 0 && <u key={c} style={{ flex: n, background: `var(${c})` }} />)}</i>
      </section>}
      {(x?.twinshelf || x?.census) && <div>
        <h2 className="bt-h">Experiments</h2>
        <div className="group bt-teams">
          {x.twinshelf && <Experiment name="Twin Shelf" about="Patient orders on quiet stock markets" p={shelfProgress(x.twinshelf, data.at)} />}
          {x.census && <Experiment name="The Census" about="Which kind of trader makes money" p={censusProgress(x.census, data.at)} />}
        </div>
      </div>}
      <div className="group bt-teams">
        {([['slow', 'Slow team', '1h and 4h candles, up to 5% risk, 3x'], ['fast', 'Fast team', '15m candles, up to 10% risk, 5x']] as const).map(([t, n, what]) => (
          <div key={t} className="srow">
            <span className="lbl">{n}<small>{data.bots.filter((b) => (b.team ?? 'slow') === t && b.alive).length} alive · {what}</small></span>
            <b className={'bt-tpnl ' + tone(teamPnl(t))}>{signed(teamPnl(t))}</b>
          </div>
        ))}
      </div>
      <table className="bt-vs">
        <caption>Average per finished trade, against bots that flip a coin</caption>
        <thead><tr><th scope="col">Strategy</th><th scope="col">Slow</th><th scope="col">Fast</th></tr></thead>
        <tbody>{Object.keys(NAMES).map((k) => (
          <tr key={k}><th scope="row">{NAMES[k]}</th>{(['slow', 'fast'] as const).map((t) => {
            const s = scores[t].get(k), v = verdict(scores[t], k)
            return <td key={t} className={s && s.n >= ENOUGH ? '' : 'muted'}>{s ? <>{signed(s.avg)}<small className={v.startsWith('ahead') ? 'up' : v.startsWith('behind') ? 'down' : ''}>{s.n} {s.n === 1 ? 'trade' : 'trades'} · {v}</small></> : '–'}</td>
          })}</tr>
        ))}</tbody>
      </table>
      <Race bots={alive.filter(fits)} now={now} focus={focus} setFocus={setFocus} />
      <p className="muted bt-note">Only living bots are drawn. The {data.bots.length - alive.length} dead ones made <span>{signed(data.bots.reduce((s, b) => s + (b.alive ? 0 : b.pnl), 0))}</span> of the <span>{signed(total)}</span>.</p>
      <div className="bt-controls">
        <div className="seg" role="radiogroup" aria-label="Show">{tabs.map(([k, l, n]) => (
          <button key={k} type="button" role="radio" aria-checked={tab === k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{l} <span className="bt-n">{n.toLocaleString('en-US')}</span></button>
        ))}</div>
        <div className="bt-filters">
        <div className="seg" role="radiogroup" aria-label="Team">{(['all', 'slow', 'fast'] as const).map((k) => (
          <button key={k} type="button" role="radio" aria-checked={team === k} className={team === k ? 'on' : ''} onClick={() => setTeam(k)}>{k[0].toUpperCase() + k.slice(1)}</button>
        ))}</div>
        {/* a pill that shows its choice; the real select sits over it, invisible, so the menu stays native */}
        <label className="bt-pick"><span className="muted">Strategy</span>{strat ? NAMES[strat] : 'All'}<ChevronDown size={14} strokeWidth={2} aria-hidden />
          <select value={strat} onChange={(e) => setStrat(e.target.value)} aria-label="Strategy">
            <option value="">All</option>{Object.entries(NAMES).map(([k, n]) => <option key={k} value={k}>{n}</option>)}</select></label>
        <label className="bt-pick"><span className="muted">Sort</span>{SORTS[sort]}<ChevronDown size={14} strokeWidth={2} aria-hidden />
          <select value={sort} onChange={(e) => setSort(e.target.value as Sort)} aria-label="Sort">
            {Object.entries(SORTS).map(([k, n]) => <option key={k} value={k}>{n}</option>)}</select></label>
        </div>
      </div>
      <div className="bt-split">
        <div>
          {tab === 'closed' ? <ClosedList data={data} byId={byId} fits={fits} sort={sort} />
            : bots.length ? <div className="bt-grid">{bots.map((b) => <Card key={b.id} b={b} now={now} bar={bar} onFocus={setFocus} />)}</div>
              : <p className="muted">{{ alive: 'No bots alive. Extinct strategies come back every week.', trading: 'Nobody is in a trade right now.', dead: 'Nobody has died yet. A bot dies the moment its money drops under $50, after 30 trades with a loss on average, or after 14 days without one. The fast team also has to beat the random bots after 15.', closed: '' }[tab]}</p>}
        </div>
        <aside className="bt-log" aria-label="Live log">
          <h2>Live log</h2>
          {data.feed.length ? [...data.feed].map((e) => ({ ...e, t: e.t + step(byId.get(e.bot)) })).sort((a, b) => b.t - a.t).map((e, i) => <LogLine key={i} e={e} byId={byId} now={now} />) : <p className="muted">Quiet so far.</p>}
        </aside>
      </div>
    </div></div></section>
  )
}

function Experiment({ name, about, p }: { name: string, about: string, p: Progress }) {
  return (
    <div className="srow bt-exp">
      <span className="lbl">{name}<small>{about}</small></span>
      <span className="bt-exp-v"><b className={p.tone}>{p.value}</b><small className="muted">{p.what}</small></span>
      <span className="bt-exp-bar" role="progressbar" aria-label={`${name} progress`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(p.done * 100)}><i style={{ width: `${p.done * 100}%` }} /></span>
      <small className={'bt-exp-f ' + (p.bad ? 'down' : 'muted')}>{p.facts}</small>
    </div>
  )
}

function Card({ b, now, bar, onFocus }: { b: Bot, now: number, bar: number | null, onFocus: (id: number | null) => void }) {
  const v = hp(b), low = b.alive && v < 30, warn = b.alive ? warning(b, now, bar) : ''
  const [state, cls] = !b.alive ? ['dead', 'bad'] : b.pos ? ['in a trade', 'on'] : low || warn.startsWith('doomed') ? ['near death', 'bad'] : ['waiting', '']
  const who = `${botName(b.id).toLowerCase()}@${b.team ?? 'slow'}`
  const prompt = (cmd: string) => <div><span className="muted">{who} $</span> {cmd}</div>
  const n = Math.round(v / 10)
  const sub = `${tag(b)} ${NAMES[b.strategy] ?? b.strategy}${b.gen ? ', gen ' + b.gen : ''}${b.parent ? ', child of ' + botName(b.parent) : ''}`
  const p = b.pos
  return (
    <article className={'bt-card' + (b.alive ? '' : ' dead')} style={{ ['--c' as string]: color(b.strategy) }} onPointerEnter={() => onFocus(b.id)} onPointerLeave={() => onFocus(null)}>
      <div className="bt-top">
        <span className={'bt-state ' + cls}>● {state}</span>
        <span className={'bt-pnl ' + tone(b.pnl)}>{signed(b.pnl)}</span>
        <span className="bt-face">{face(b)}</span>
        <span className="bt-name"><span>{botName(b.id)}</span>{b.team === 'fast' && <span className="bt-fast">fast</span>}</span>
        <span className="bt-sub muted" title={sub}>{sub}</span>
        {b.alive && <span className={'bt-hp' + (low ? ' low' : '')}>HP <span className="bt-meter">{'█'.repeat(n)}<i>{'█'.repeat(10 - n)}</i></span> {v}</span>}
      </div>
      <div className="bt-term">
        {!b.alive ? <>{prompt('exit')}<div className="muted">{DEATHS[b.reason ?? ''] ?? 'died'}{b.died ? `, ${span(now - b.died)} ago` : ''}</div></>
          : p ? <>
            {prompt('status')}
            <div><span className={tone(p.upnl)}>●</span> {p.side > 0 ? 'long' : 'short'} {b.market} {usd.format(p.size)} @ {(p.size / Math.max(1, money(b))).toFixed(1)}x</div>
            <div className="muted">  entry {p.entry}{p.stop === p.entry ? '  stop at entry' : <>{'\n'}  stop  {p.stop}</>}</div>
            <div className="muted">  pnl <span className={tone(p.upnl)}>{signed(p.upnl)}</span>  open {span(now - p.since)}</div>
          </> : <>{prompt('think')}<div className="bt-text">{b.thought || 'Waiting for my setup.'}</div></>}
        {warn && <div className="bt-warn">! {warn}</div>}
      </div>
      <div className="bt-stats">
        <div><small>Cash</small><b>{usd.format(money(b))}</b></div><div><small>Risk</small><b>{(b.risk * 100).toFixed(1)}%</b></div>
        <div><small>Speed</small><b>{b.tf}</b></div><div><small>Trades</small><b>{b.trades}{b.alive && b.strategy !== 'random' && <span className="muted" title={`Real money needs ${LIVE_TRADES} trades, and a better average than the random bots`}>/{LIVE_TRADES}</span>}</b></div>
      </div>
    </article>
  )
}

function ClosedList({ data, byId, fits, sort }: { data: Data, byId: Map<number, Bot>, fits: (b: Bot) => boolean, sort: Sort }) {
  const now = data.updated
  const by: Partial<Record<Sort, (a: Closed, b: Closed) => number>> = { win: (a, b) => b.pnl - a.pnl, loss: (a, b) => a.pnl - b.pnl, old: (a, b) => a.close - b.close }
  const rows = (data.closed ?? []).filter((t) => { const b = byId.get(t.bot); return b && fits(b) }).sort(by[sort] ?? ((a, b) => b.close - a.close))
  if (!rows.length) return <p className="muted">No finished trades yet. They show up here the moment a bot closes one.</p>
  const won = rows.filter((t) => t.pnl > 0).length, sum = rows.reduce((s, t) => s + t.pnl, 0)
  return <>
    <p className="bt-tsum muted"><b>{rows.length}</b> trades · <b>{Math.round(won / rows.length * 100)}%</b> won · total <b className={tone(sum)}>{signed(sum)}</b>{data.trades > data.closed!.length && <> · from the newest {data.closed!.length} of {data.trades.toLocaleString('en-US')}, since {day(Math.min(...data.closed!.map((t) => t.close)))}</>}</p>
    <div className="group bt-list">{rows.map((t, i) => {
      const b = byId.get(t.bot)!, s = step(b), close = t.close + s
      const why = t.reason === 'stop' && t.pnl > 0 ? 'locked profit' : REASONS[t.reason] ?? t.reason
      return (
        <div key={i} className="bt-row" style={{ ['--c' as string]: color(b.strategy) }}>
          <span className="bt-rface">{face(b)}</span>
          <span className="bt-rwho"><b>{botName(t.bot)}</b>{b.team === 'fast' && <span className="bt-fast">fast</span>}
            <small className="muted">{t.side > 0 ? 'long' : 'short'} {t.market} · {why} · took {span(t.close - t.open)}</small></span>
          <span className="bt-rpx muted"><small>{(+t.entry).toPrecision(5)} → {(+t.exit).toPrecision(5)}</small>
            <small>{clock(t.open + s)} → {clock(close)}{day(close) !== day(now - 1) ? ', ' + day(close) : ''}</small></span>
          <span className={'bt-rpnl ' + tone(t.pnl)}>{signed(t.pnl)}</span>
        </div>
      )
    })}</div>
  </>
}

function LogLine({ e, byId, now }: { e: Feed, byId: Map<number, Bot>, now: number }) {
  const b = byId.get(e.bot), name = <b>{b ? botName(b.id) : `#${e.bot}`}</b>
  let what: React.ReactNode = null, v = ''
  if (e.kind === 'open') what = <>{name} opened {e.detail}</>
  else if (e.kind === 'close') {
    const [mk, pnl, reason] = e.detail.split(' ')
    what = <>{name} closed {mk} <span className="muted">({REASONS[reason] ?? reason})</span></>
    v = signed(+pnl)
  } else if (e.kind === 'birth') what = b?.parent ? <>{name} was born, child of {botName(b.parent)}</> : <>{name} joined</>
  else what = <>{name} {DEATHS[e.detail] ?? 'died'}</>
  return <div className="bt-line"><time className="muted">{day(e.t) === day(now - 1) ? clock(e.t) : day(e.t)}</time><span>{what}</span><span className={tone(+v.replace(/[^\d.-]/g, '') * (v.startsWith('−') ? -1 : 1))}>{v}</span></div>
}

/** Every bot's money over time, one line each, hourly; the three leaders named at the end. */
function Race({ bots, now, focus, setFocus }: { bots: Bot[], now: number, focus: number | null, setFocus: (id: number | null) => void }) {
  // a callback ref: the empty note and the chart swap places, and the observer has to follow the one shown
  const [el, setEl] = useState<HTMLElement | null>(null)
  const [w, setW] = useState(800)
  const [tip, setTip] = useState<{ x: number, y: number, text: string } | null>(null)
  useEffect(() => {
    if (!el) return
    const ro = new ResizeObserver(() => setW(el.clientWidth))
    ro.observe(el)
    return () => ro.disconnect()
  }, [el])
  const lines = bots.filter((b) => (b.hist?.length ?? 0) > 1)
  if (!lines.length) return <p className="muted bt-race-empty" ref={setEl}>The race starts after the bots' first full hour. Each bot becomes a line here.</p>
  const H = w < 600 ? 220 : 300, L = 44, R = w < 600 ? 96 : 140, T = 10, B = 22
  const n = Math.max(...lines.map((b) => b.hist!.length))
  const all = lines.flatMap((b) => b.hist!)
  let lo = Math.min(100, ...all), hi = Math.max(100, ...all)
  const pad = Math.max(1, (hi - lo) * 0.06); lo -= pad; hi += pad
  const x = (i: number) => L + (w - L - R) * i / (n - 1), y = (v: number) => T + (H - T - B) * (1 - (v - lo) / (hi - lo))
  const t0 = now - (n - 1) * 36e5
  const raw = (hi - lo) / 4, p10 = 10 ** Math.floor(Math.log10(raw)), f = raw / p10
  const stepY = (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * p10
  const ticks: number[] = []
  for (let v = Math.ceil(lo / stepY) * stepY; v <= hi; v += stepY) ticks.push(v)
  const lead = [...lines].sort((a, b) => b.pnl - a.pnl).slice(0, 3)
  const tags = lead.map((b) => ({ b, y: y(b.hist!.at(-1)!) })).sort((a, c) => a.y - c.y)
  for (let i = 1; i < tags.length; i++) tags[i].y = Math.max(tags[i].y, tags[i - 1].y + 16)
  const move = (ev: React.PointerEvent) => {
    const r = el!.getBoundingClientRect(), px = ev.clientX - r.left, py = ev.clientY - r.top
    const i = Math.round((px - L) / (w - L - R) * (n - 1))
    let best: Bot | null = null, val = 0, dist = 1e9
    for (const b of lines) {
      const v = b.hist![i - (n - b.hist!.length)]
      if (v === undefined) continue
      const d = Math.abs(y(v) - py)
      if (d < dist) { dist = d; best = b; val = v }
    }
    if (!best || dist > 40) { setFocus(null); setTip(null); return }
    setFocus(best.id)
    setTip({ x: px, y: py, text: `${botName(best.id)} ${usd.format(val)} · ${day(t0 + i * 36e5)} ${clock(t0 + i * 36e5)}` })
  }
  return (
    <div className={'bt-race' + (focus !== null ? ' focus' : '')} ref={setEl} style={{ height: H }}>
      <svg width={w} height={H} role="img" aria-label={`Money of ${lines.length} bots over time`}>
        {ticks.map((v) => <g key={v}><line className="bt-grid-l" x1={L} x2={w - R} y1={y(v)} y2={y(v)} /><text className="bt-axis" x={L - 8} y={y(v) + 4} textAnchor="end">${Math.round(v)}</text></g>)}
        <line className="bt-base" x1={L} x2={w - R} y1={y(100)} y2={y(100)} />
        {[0, 0.5, 1].map((fr) => <text key={fr} className="bt-axis" x={L + (w - L - R) * fr} y={H - 4} textAnchor={fr === 0 ? 'start' : fr === 1 ? 'end' : 'middle'}>{(n > 72 ? day : clock)(t0 + (now - t0) * fr)}</text>)}
        {lines.map((b) => {
          const off = n - b.hist!.length // younger bots start later
          return <polyline key={b.id} className={'bt-l' + (lead.includes(b) ? ' lead' : '') + (b.team === 'fast' ? ' fast' : '') + (focus === b.id ? ' on' : '')}
            stroke={color(b.strategy)} points={b.hist!.map((v, i) => `${x(i + off).toFixed(1)},${y(v).toFixed(1)}`).join(' ')} />
        })}
        {tags.map(({ b, y: ty }) => <g key={b.id}>
          <circle className="bt-end" r={4} cx={x(n - 1)} cy={y(b.hist!.at(-1)!)} fill={color(b.strategy)} />
          <text className="bt-tag" x={w - R + 10} y={ty + 4}>{botName(b.id)} <tspan className="bt-axis">{signed(b.pnl)}</tspan></text>
        </g>)}
        <rect x={L} width={w - L - R} height={H} fill="transparent" onPointerMove={move} onPointerLeave={() => { setFocus(null); setTip(null) }} />
      </svg>
      {tip && <div className="bt-tip" style={{ left: Math.min(tip.x + 14, w - 220), top: tip.y - 36 }}>{tip.text}</div>}
    </div>
  )
}
