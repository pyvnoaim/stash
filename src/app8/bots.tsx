/* Bot: the owner's one paper trading bot (bot/rider.py), read through /api/bot. The wheel from Agents with its eight steps between its
   figures and the coin picked, that coin's chart, what the top traders open, the money, the coins and the trades. Its buttons trade on paper too. */
import { useCallback, useEffect, useRef, useState } from 'react'
import { Calculator, Fish, Hand, LogOut, Radar, ShieldAlert, TrendingUp, Zap } from 'lucide-react'
import { slides } from './motion.ts'
import { big, dayMove, doing, ENOUGH, gone, lean, long, nearest, next, percent, place, plan, price, signed, stuck, tone, wayOut, why, type Coin, type Live, type Open, type Page, type Step, type Who } from '../lib/bots.ts'
import { Creature, Px, Wheel, type Cast } from './agents.tsx'
import { toast } from './store.ts'

/** Whether this account has the bot: the sidebar shows the page only then (the server 404s for everyone else).
    Asked again whenever signing in or out changes `auth`; offline keeps the last answer. */
export function useHasBots(auth: unknown) {
  const [ok, setOk] = useState(false)
  useEffect(() => {
    let live = true
    // 502 is the owner's route with the bot down: still theirs
    void fetch('/api/bot', { cache: 'no-store' }).then((r) => r.ok || r.status === 502, () => null)
      .then((v) => { if (live && v !== null) setOk(v) })
    return () => { live = false }
  }, [auth])
  return ok
}

const STEPS: Cast<Step> = {
  scan: { name: 'Scanner', color: '#8a55e0', icon: Radar, wears: <><Px c="#6b5444" r={[[-24, -20, 48, 5], [-14, -32, 28, 12]]} /><Px c="#8a55e0" r={[[-14, -23, 28, 4]]} /></> },
  signal: { name: 'Signal', color: '#3b74ea', icon: TrendingUp, wears: <><Px c="#b9c2cc" r={[[-23, -24, 46, 14]]} /><Px c="#6cc6e0" r={[[-19, -21, 15, 8], [4, -21, 15, 8]]} /></> },
  check: { name: 'Doubter', color: '#6d7889', icon: Hand, wears: <Px c="#7c2622" r={[[-15, -12, 12, 3], [-15, -1, 12, 3], [-15, -9, 3, 8], [-6, -9, 3, 8], [3, -12, 12, 3], [3, -1, 12, 3], [3, -9, 3, 8], [12, -9, 3, 8], [-3, -8, 6, 3]]} /> },
  size: { name: 'Sizer', color: '#a9770f', icon: Calculator, wears: <Px c="#f0c419" r={[[-2, -34, 4, 14], [-22, -34, 44, 4], [-26, -28, 12, 4], [14, -28, 12, 4]]} /> },
  trade: { name: 'Trader', color: '#d9642b', icon: Zap, wears: <><Px c="#f0b429" r={[[-25, -20, 50, 5], [-18, -31, 36, 11]]} /><Px c="#c98a12" r={[[-3, -35, 6, 15]]} /></> },
  stop: { name: 'Stop guard', color: '#d0404b', icon: ShieldAlert, wears: <><Px c="#2a4da8" r={[[-20, -30, 40, 10]]} /><Px c="#172f6b" r={[[-24, -20, 48, 5]]} /><Px c="#f0c419" r={[[-4, -29, 8, 8]]} /></> },
  exit: { name: 'Way out', color: '#21935f', icon: LogOut, wears: <><Px c="#f0c419" r={[[-18, -22, 36, 7], [-18, -30, 7, 8], [-4, -32, 8, 10], [11, -30, 7, 8]]} /><Px c="#df4a55" r={[[-2, -20, 4, 4]]} /></> },
whale: { name: 'Whale watch', color: '#cb4596', icon: Fish, wears: <Px c="#cb4596" r={[[-24, -21, 42, 6], [-20, -28, 32, 8], [-6, -33, 5, 5]]} /> },
}
const COLORS: Record<string, string> = { BTC: '#c9731a', ETH: '#5b6bd0', SOL: '#8b56e0', XRP: '#5c6675', DOGE: '#a9770f', BNB: '#a8800a', ADA: '#2a62c9', LINK: '#3b74ea', AVAX: '#d0404b', LTC: '#6d7889' }
const NAMES: Record<Who, string> = { bot: 'Rider', you: 'You', whale: 'Whales' }
const AMOUNTS = [25, 50, 100], LEVERAGES = [1, 3, 5, 10]

const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' })
const clock = (t: number) => new Date(t).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', hour12: false })
const day = (t: number) => new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })
const when = (t: number) => `${day(t)}, ${clock(t)}`
const Mark = ({ coin }: { coin: string }) => <i className="bt-mark" style={{ background: COLORS[coin] ?? 'var(--muted)' }} aria-hidden="true">{coin[0]}</i>

/** The element's width, so that a chart's text keeps its size on every screen. */
function useWidth() {
  const ref = useRef<HTMLDivElement>(null), [w, setW] = useState(0)
  useEffect(() => {
    const o = new ResizeObserver(([e]) => setW(e.contentRect.width))
    if (ref.current) o.observe(ref.current)
    return () => o.disconnect()
  }, [])
  return [ref, w] as const
}

/** The last five days as one line, stretched to the room there is. */
function Week({ c, px }: { c: Coin, px: number }) {
  const v = [...c.candles.map((k) => k[4]), px], lo = Math.min(...v), hi = Math.max(...v)
  const p = v.map((y, i) => `${((i / (v.length - 1)) * 100).toFixed(2)},${(3 + ((hi - y) / (hi - lo || 1)) * 34).toFixed(2)}`).join(' ')
  return <svg className="bt-week" viewBox="0 0 100 40" preserveAspectRatio="none" aria-hidden="true"><polygon points={`0,40 ${p} 100,40`} /><polyline points={p} /></svg>
}

/** Hourly candles with the prices that matter: where it would open a trade, or where the open one ends. */
function Chart({ name, c, px, open }: { name: string, c: Coin, px: number, open?: Open }) {
  const [ref, w] = useWidth(), [at, setAt] = useState<number | null>(null)
  const H = 340, R = 62, k = c.candles.slice(w < 560 ? -60 : -120)
  const out = open ? wayOut(open, c) : null, to = nearest(c, px)
  const lines: [string, number, string][] = open
    ? [[open.side > 0 ? 'Bought' : 'Sold short', open.entry, '--fg'], ...(open.stop === null ? [] : [['Stop', open.stop, '--red'] as [string, number, string]]), ...(out === null ? [] : [['Way out', out, '--bt-up'] as [string, number, string]])]
    : [to.side > 0 ? ['Buys above', to.at, '--bt-up'] : ['Short below', to.at, '--red']]
  const all = [px, ...lines.map((l) => l[1]), ...k.flatMap((x) => [x[2], x[3]])], lo = Math.min(...all), hi = Math.max(...all)
  const bw = (w - R) / (k.length + 1), x = (i: number) => (i + 0.5) * bw, y = (v: number) => 24 + ((hi - v) / (hi - lo || 1)) * (H - 74)
  const h = at === null ? null : k[at]
  // labels of lines that nearly touch would cover each other: the lower one goes under its line
  const order = lines.map((l) => l[1]).sort((a, b) => b - a)
  return (
    <section className="ag-box" aria-label={`${name} chart`}>
      <div className="ag-bar"><h2><Mark coin={name} />{name}</h2><span>{h ? `${when(h[0] + 36e5)}: closed at ${price(h[4])}, between ${price(h[3])} and ${price(h[2])}` : `1-hour candles, last ${Math.round(k.length / 24)} days`}</span></div>
      <div ref={ref} className="bt-chart">
        {w > 0 && k.length > 0 && <svg width={w} height={H} role="img" aria-label={`${name} at ${price(px)}. ${lines.map((l) => `${l[0]} ${price(l[1])}`).join(', ')}.`}
          onPointerMove={(e) => { const i = Math.floor((e.clientX - e.currentTarget.getBoundingClientRect().left) / bw); setAt(i >= 0 && i < k.length ? i : null) }} onPointerLeave={() => setAt(null)}>
          {h && <rect x={x(at!) - bw / 2} width={bw} y="0" height={H - 24} className="bt-at" />}
          {k.map((b, i) => <g key={b[0]} className={b[4] >= b[1] ? 'up' : 'down'}>
            <path d={`M${x(i)} ${y(b[2])}V${y(b[3])}`} stroke="currentColor" /><rect x={x(i) - bw * 0.34} width={bw * 0.68} y={y(Math.max(b[1], b[4]))} height={Math.max(1, Math.abs(y(b[1]) - y(b[4])))} fill="currentColor" />
          </g>)}
          {k.map((b, i) => new Date(b[0]).getHours() === 0 && x(i) > 20 && x(i) < w - R - 20 && <text key={b[0]} x={x(i)} y={H - 6} textAnchor="middle">{day(b[0])}</text>)}
          {lines.map(([n, v, color]) => <g key={n} style={{ color: `var(${color})` }}>
            <path d={`M0 ${y(v)}H${w - R}`} stroke="currentColor" strokeDasharray="5 5" /><text x="2" y={y(v) + (v === order[0] ? -7 : 17)} className="bt-line">{n} {price(v)}</text>
          </g>)}
          <path d={`M${x(k.length - 1)} ${y(px)}H${w - R}`} stroke="var(--fg)" /><rect x={w - R + 2} y={y(px) - 12} width={R - 2} height="24" rx="7" fill="var(--fg)" /><text x={w - R / 2 + 1} y={y(px) + 4.5} textAnchor="middle" className="bt-now">{price(px)}</text>
        </svg>}
      </div>
    </section>
  )
}

function Money({ s, who, money, at }: { s: Page, who: Who, money: number, at: number }) {
  const [ref, w] = useWidth(), H = 200, R = 62, e: [number, number][] = [...s.equity[who], [at, money]]
  const vs = [s.begin, ...e.map((p) => p[1])], lo = Math.min(...vs) - 0.5, hi = Math.max(...vs) + 0.5, a = e[0]?.[0] ?? 0, b = e[e.length - 1]?.[0] ?? 0
  const x = (t: number) => ((t - a) / (b - a || 1)) * (w - R - 6), y = (v: number) => 12 + ((hi - v) / (hi - lo)) * (H - 50), p = e.map((q) => `${x(q[0]).toFixed(1)},${y(q[1]).toFixed(1)}`).join(' ')
  return (
    <section className="ag-box" aria-label="Money">
      <div className="ag-bar"><h2>{who === 'bot' ? 'Money' : who === 'you' ? 'Your money' : 'The whales’ money'}</h2><span>Since {day(s.start)}</span></div>
      <div ref={ref} className="bt-chart">
        {e.length < 4 ? <p className="muted">The line starts after three hours.</p> : w > 0 && <svg width={w} height={H} role="img" aria-label={`From ${usd.format(s.begin)} to ${usd.format(money)}`}>
          <path d={`M0 ${y(s.begin)}H${w - R}`} stroke="var(--line)" strokeDasharray="5 5" />
          {Math.abs(y(s.begin) - y(money)) > 20 && <text x={w - R / 2 + 1} y={y(s.begin) + 4.5} textAnchor="middle">${s.begin}</text>}
          <polyline points={p} fill="none" stroke="var(--fg)" strokeWidth="2" strokeLinejoin="round" />
          <rect x={w - R + 2} y={y(money) - 12} width={R - 2} height="24" rx="7" fill="var(--fg)" /><text x={w - R / 2 + 1} y={y(money) + 4.5} textAnchor="middle" className="bt-now">{usd.format(money)}</text>
          <text x="0" y={H - 6}>{when(a)}</text><text x={w - R - 6} y={H - 6} textAnchor="end">Now</text>
        </svg>}
      </div>
    </section>
  )
}

/** What the top traders open, and how copying them has gone. */
function Whales({ s, l, copy, busy, size }: { s: Page, l: Live, copy: (coin: string, side: 1 | -1) => void, busy: boolean, size: number }) {
  const { n, moves, avg } = s.whales, { n: done } = s.done.whale
  return (
    <section className="ag-box bt-list" aria-label="Whales">
      <div className="ag-bar"><h2>Whales</h2><span>{n ? `Following ${n} top traders` : 'Finding the top traders…'}</span></div>
      {moves.length > 0 && <ol className="bt-trades scroll" tabIndex={0} aria-label="What they opened, newest first">
        {moves.map((m) => {
          const now = m.made ?? m.side * ((l.px[m.coin] ?? m.px) / m.px - 1), mine = s.open.some((o) => o.who === 'you' && o.coin === m.coin)
          return (
            <li key={m.id} className="bt-move"><Mark coin={m.coin} />
              <span><b>{m.coin} {long(m).toLowerCase()}, {big(m.usd)}</b><small>{when(m.t)}. {m.whale}, up {big(m.past)} before this month</small></span>
              <span className="bt-made"><b className={tone(now * 100)}>{percent(now)}</b><small>{m.made !== null ? 'after 4 hours' : m.trade === null ? 'since, not copied' : 'so far'}</small></span>
              <button type="button" className="btn" disabled={busy || mine} title={mine ? `You already have ${m.coin} open` : undefined} aria-label={`Copy: ${m.side > 0 ? 'buy' : 'short'} ${m.coin} for $${size}`} onClick={() => copy(m.coin, m.side)}>Copy ${size}</button>
            </li>
          )
        })}
      </ol>}
      <p className="muted bt-note">{moves.length ? '' : 'Nothing new yet: only positions over $100k opened from now on count. '}Each one is copied for about $10 and closed after 4 hours. {done ? `${done} finished, ${percent(avg ?? 0)} each on average after costs. ` : ''}
        {done < ENOUGH ? `Under ${ENOUGH} that can be luck.` : 'That is enough to say something.'}</p>
    </section>
  )
}

/** onGone: this account has no bot (a page restored after another account used this browser). */
export function BotsSheet({ onGone }: { onGone: () => void }) {
  const [page, setPage] = useState<Page | null>(null), [live, setLive] = useState<Live & { at: number } | null>(null)
  const [down, setDown] = useState(false)
  const [step, setStep] = useState<string | null>(null)
  const [picked, setPicked] = useState<string | null>(null)
  const [who, setWho] = useState<Who>('bot')
  const [usdIn, setUsdIn] = useState(AMOUNTS[1]), [lev, setLev] = useState(1)
  const [busy, setBusy] = useState(false)
  const rev = useRef(0), here = useRef(true)
  /** The prices, and the rest of the page when the bot says it changed. */
  const look = useCallback(async () => {
    const read = async (path: string) => {
      const r = await fetch(path, { cache: 'no-store' })
      if (r.status === 404 || r.status === 401) { if (here.current) onGone(); throw new Error('gone') }
      if (!r.ok) throw new Error(String(r.status))
      return r.json()
    }
    try {
      const l: Live = await read('/api/bot/live')
      if (l.rev !== rev.current) { const p: Page = await read('/api/bot'); if (!here.current) return null; rev.current = l.rev; setPage(p) }
      if (!here.current) return null
      setLive({ ...l, at: Date.now() }); setDown(false)
      return l
    } catch { if (here.current) setDown(true); return null }
  }, [onGone])
  useEffect(() => {
    here.current = true
    let t = 0
    // one after the other, so a slow answer never comes in after a newer one; a hidden tab skips the turn
    const turn = async () => { if (document.visibilityState === 'visible') await look(); if (here.current) t = window.setTimeout(() => void turn(), 3000) }
    void turn()
    return () => { here.current = false; clearTimeout(t) }
  }, [look])
  /** A button: the bot picks it up at its next look, and what it says then is what happened. */
  const ask = async (what: { do: 'open' | 'close' | 'pause' | 'go', id?: number, coin?: string, side?: number, usd?: number }, done: string) => {
    if (busy) return
    setBusy(true)
    try {
      const r = await fetch('/api/bot', { method: 'POST', body: JSON.stringify(what) })
      if (!r.ok) throw new Error(String(r.status))
      const { key } = await r.json() as { key: string }
      for (let i = 0; i < 30 && here.current; i++) {
        await new Promise((ok) => setTimeout(ok, 1000))
        const l = await look()
        if (l && key in l.answers) { toast(l.answers[key] ?? done); if (what.do === 'open' && !l.answers[key]) setWho('you'); return }
      }
      if (here.current) toast('The bot has not answered yet. Look at the trades before you try again.')
    } catch { toast('That did not reach the bot. Nothing was done.') } finally { setBusy(false) }
  }
  const s = page, l = live, names = s && l ? Object.keys(s.coins).filter((n) => l.px[n]) : []
  if (!s || !l || !names.length) {
    return <section className="sheet" aria-label="Bot"><div className="plain"><div><h1>Bot</h1>
      <p>{down ? 'The bot is not answering. Stash keeps trying.' : 'Loading the bot…'}</p></div></div></section>
  }
  const late = stuck(l, l.at), bad = down || late, bots = s.open.filter((o) => o.who === 'bot')
  const lit = bad ? '' : [bots.length ? 'stop exit' : s.paused ? '' : 'scan', s.whales.n ? 'whale' : ''].filter(Boolean).join(' ')
  // the coin the card, the chart and the list agree on: the one clicked, else the open trade's, else the one closest to a trade
  const near = [...names].sort((a, b) => nearest(s.coins[a], l.px[a]).far - nearest(s.coins[b], l.px[b]).far)
  const held = s.open.filter((o) => o.who !== 'whale'), first = held.find((o) => names.includes(o.coin))?.coin
  const coin = picked && names.includes(picked) ? picked : first ?? near[0], c = s.coins[coin], px = l.px[coin], holds = held.filter((o) => o.coin === coin)
  const shown = (step ?? (bots.length ? 'stop' : 'scan')) as Step, pnl = (o: Open) => l.pnl[o.id] ?? 0
  const money = l.money[who], total = money - s.begin, today = money - (s.day[who] ?? s.begin), { n, won } = s.done[who]
  const used = (w: Who) => s.open.reduce((sum, o) => sum + (o.who === w ? o.sz * (l.px[o.coin] ?? o.entry) : 0), 0)
  const to = nearest(c, px), move = dayMove(c, px), would = plan(c, px, l.money.bot, used('bot')), last = s.checks.find((x) => x.coin === coin), whales = lean(s.whales.lean[coin])
  const mine = holds.some((o) => o.who === 'you'), open = s.open.filter((o) => o.who === who), shut = s.trades.filter((t) => t.who === who)
  // what fits in ten times your money, a little under it because prices move until the bot has it; with no room left the bot says so
  const room = Math.floor(l.money.you * 9.9 - used('you')), wish = usdIn * lev, size = room < 10 ? wish : Math.min(wish, room)
  const buy = (k: string, side: 1 | -1) => void ask({ do: 'open', coin: k, side, usd: size }, `${side > 0 ? 'Bought' : 'Sold short'} ${k} for $${size}, on paper`)
  const close = (o: Open) => void ask({ do: 'close', id: o.id }, `Closed ${o.coin}`)
  return (
    <section className="sheet" aria-label="Bot"><div className="sheet-scroll scroll bt-ground"><div className="ag bt">
      <header className="bt-head">
        <svg viewBox="-28 -17 56 36" aria-hidden="true"><Creature /></svg>
        <div><h1>Rider</h1>
          {bad ? <p className="down">{down ? 'The bot is not answering right now' : `No new prices since ${when(l.beat)}. The bot may be stuck.`}</p>
            : <p><b>Paper money</b><i aria-hidden="true" className={s.paused ? 'off' : ''} />{bots.length ? `In ${bots.length === 1 ? 'a trade' : `${bots.length} trades`}${s.paused ? ', opens nothing new' : ''}` : s.paused ? 'Paused' : 'Waiting for a breakout'}<span>Real Hyperliquid prices, live</span></p>}</div>
        <div className="bt-money">
          <strong>{usd.format(money)}</strong>
          <p>From {usd.format(s.begin).replace('.00', '')}, {n ? <>{n} {n === 1 ? 'trade' : 'trades'}, <span className="up">{won} won</span>, <span className="down">{n - won} lost</span></> : 'no finished trade yet'}</p>
          <div ref={slides} className="seg" role="group" aria-label="Whose money">{(['bot', 'you', 'whale'] as const).map((w) => <button key={w} type="button" className={who === w ? 'on' : ''} aria-pressed={who === w} onClick={() => setWho(w)}>{NAMES[w]}</button>)}</div>
        </div>
      </header>
      <section className="ag-box" aria-label="At work">
        <div className="ag-bar"><h2>{bad ? 'Not working' : s.paused ? 'Paused' : 'At work'}</h2><span>{s.paused ? 'Stops still work' : `Next decision at ${clock(next(l.beat))}`}</span>
          <button type="button" className="btn" disabled={busy || bad} onClick={() => void ask({ do: s.paused ? 'go' : 'pause' }, s.paused ? 'Rider trades again' : 'Paused. Open trades keep their stops.')}>{s.paused ? 'Resume' : 'Pause'}</button></div>
        <div className="bt-crew">
          <div className="bt-side">
            <dl>
              <div><dt>Profit since {day(s.start)}</dt><dd className={tone(total)}>{signed(total)}</dd></div>
              <div><dt>Today</dt><dd className={tone(today)}>{signed(today)}</dd></div>
              <div><dt>In trades</dt><dd className="bl">{usd.format(used(who))}</dd></div>
              <div><dt>Trades won</dt><dd>{n ? `${Math.round((won / n) * 100)}%` : 'None yet'}</dd></div>
            </dl>
            <div className="ag-now" aria-live="polite"><p key={shown}><b>{STEPS[shown].name}</b><small>{doing(shown, s, l, clock)}</small></p></div>
          </div>
          <Wheel cast={STEPS} lit={lit} share={Math.round(gone(l.beat) * 60) / 60} label="Rider" pick={step} onPick={setStep} />
          <div className="bt-pos">
            {holds.map((o) => { const out = wayOut(o, c); return (
              <div key={o.id} className="bt-act">
                <span><b>{long(o)} {coin}</b><small>{o.who === 'you' ? 'Yours' : 'Rider’s'}, {usd.format(o.sz * px)} since {when(o.open_t)}</small></span><b>{signed(pnl(o))}</b>
                <small>Stop {price(o.stop ?? 0)}{out === null ? '' : `, way out ${price(out)}`}</small>
                <button type="button" className="btn" disabled={busy || bad} onClick={() => close(o)}>Close</button>
              </div>
            ) })}
            {!holds.length && <div className="bt-act none"><span><b>{coin}</b><small>{to.far.toFixed(1)}% from {to.side > 0 ? 'buying' : 'going short'}</small></span><b>{price(px)}</b></div>}
            <div className="bt-card">
              <p><b>Last 5 days</b><span className={tone(move * 100)}>{percent(move)} in a day</span></p>
              <Week c={c} px={px} />
              {!holds.some((o) => o.who === 'bot') && <>
                <span className="bt-range" aria-hidden="true"><i style={{ left: `${place(c, px) * 100}%` }} /></span>
                <dl><div><dt>5-day low</dt><dd>{price(c.low)}</dd></div><div><dt>5-day high</dt><dd>{price(c.high)}</dd></div></dl>
                <small>{to.side > 0 ? 'Up over 30 days, so Rider only buys, above the high.' : 'Down over 30 days, so Rider only goes short, under the low.'} {would ? `It would put in ${usd.format(would.usd).replace(/\.\d+/, '')}, stop at ${price(would.stop)}.` : 'That would be too small to trade now.'}</small>
              </>}
              {whales !== null && <small>Whales: {Math.round(whales * 100)}% of their {coin} money bets on a rise.</small>}
              {last && <small>Last decision at {clock(last.bar + 9e5)}: {last.said.charAt(0).toLowerCase() + last.said.slice(1)}</small>}
            </div>
            {!mine && <div className="bt-card" role="group" aria-label={`Trade ${coin} yourself`}>
              <p><b>Trade {coin} yourself</b><span className="muted">On paper</span></p>
              <div ref={slides} className="seg" role="group" aria-label="For how much">{AMOUNTS.map((a) => <button key={a} type="button" className={usdIn === a ? 'on' : ''} aria-pressed={usdIn === a} onClick={() => setUsdIn(a)}>${a}</button>)}</div>
              <div ref={slides} className="seg" role="group" aria-label="Leverage">{LEVERAGES.map((a) => <button key={a} type="button" className={lev === a ? 'on' : ''} aria-pressed={lev === a} onClick={() => setLev(a)}>{a}x</button>)}</div>
              <div className="bt-do"><button type="button" className="btn" disabled={busy || bad} onClick={() => buy(coin, 1)}>Buy</button><button type="button" className="btn" disabled={busy || bad} onClick={() => buy(coin, -1)}>Go short</button></div>
              <small>A ${size} trade{size < wish && ', all that still fits'}. The stop is {percent((5 * c.atr) / px).replace('+', '')} away, set for you, and would lose about {usd.format(size * ((5 * c.atr) / px + 0.0011))}. You close it.{lev > 1 && ' If too little of your money is left, all your trades are liquidated.'}</small>
            </div>}
          </div>
        </div>
      </section>
      <div className="bt-two">
        <div className="bt-col"><Chart name={coin} c={c} px={px} open={holds[0]} /><Whales s={s} l={l} busy={busy || bad} copy={buy} size={size} /><Money s={s} who={who} money={money} at={l.beat} /></div>
        <div className="bt-col">
          <section className="ag-box bt-list" aria-label="Coins">
            <div className="ag-bar"><h2>Coins</h2><span>Click one to look closer</span></div>
            {names.map((k) => {
              const o = held.find((x) => x.coin === k), far = nearest(s.coins[k], l.px[k])
              return (
                <button key={k} type="button" className="bt-coin" aria-pressed={coin === k} onClick={() => setPicked(k)}>
                  <Mark coin={k} /><b>{k}</b><Week c={s.coins[k]} px={l.px[k]} />
                  <span><b>{price(l.px[k])}</b><small className={o ? tone(pnl(o)) : ''}>{o ? `${long(o)} ${signed(pnl(o))}` : `${far.far.toFixed(1)}% to ${far.side > 0 ? 'buy' : 'short'}`}</small></span>
                </button>
              )
            })}
          </section>
          <section className="ag-box bt-list" aria-label="Trades">
            <div className="ag-bar"><h2>{who === 'bot' ? 'Trades' : who === 'you' ? 'Your trades' : 'Copies of the whales'}</h2><span>{open.length} open, {n} finished</span></div>
            {open.length + shut.length > 0 && <ol className="bt-trades scroll" tabIndex={0} aria-label="Newest first">
              {[...open].reverse().map((t) => <li key={t.id} className="open"><Mark coin={t.coin} /><span><b>{t.coin} {long(t).toLowerCase()}</b><small>{when(t.open_t)}, still open</small></span><b className={tone(pnl(t))}>{signed(pnl(t))}</b></li>)}
              {shut.map((t) => <li key={t.id}><Mark coin={t.coin} /><span><b>{t.coin} {long(t).toLowerCase()}</b><small>{when(t.close_t)}. {why(t)}</small></span><b className={tone(t.pnl)}>{signed(t.pnl)}</b></li>)}
            </ol>}
            <p className="muted bt-note">{who === 'bot' ? 'Expect about one a day. On past prices one in four won, a few big winners paid for the rest, and on the way the money once fell by more than half.'
              : who === 'you' ? 'What you buy, short or copy here, from $100 of its own. See if you beat Rider.' : 'From $100 of its own, so it never mixes with Rider’s result.'}</p>
          </section>
        </div>
      </div>
    </div></div></section>
  )
}
