/* Bot: the owner's one paper trading bot (bot/solo.py), read through /api/bot. The wheel from Agents with its
   eight steps between its figures and the coin picked, that coin's chart, its money, its trades and the coins it watches. */
import { useEffect, useRef, useState } from 'react'
import { CalendarX2, Calculator, Hand, LogOut, Radar, ShieldAlert, TrendingUp, Zap } from 'lucide-react'
import { away, BAR, dayMove, doing, gone, long, nearest, place, plan, price, signed, stuck, tone, wayOut, WHY, type Coin, type Open, type Solo, type Step } from '../lib/bots.ts'
import { Creature, Px, Wheel, type Cast } from './agents.tsx'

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
  day: { name: 'Day limit', color: '#cb4596', icon: CalendarX2, wears: <Px c="#cb4596" r={[[-24, -21, 42, 6], [-20, -28, 32, 8], [-6, -33, 5, 5]]} /> },
}
const COLORS: Record<string, string> = { BTC: '#c9731a', ETH: '#5b6bd0', SOL: '#8b56e0' }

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

/** The last seven days as one line, stretched to the room there is. */
function Week({ c }: { c: Coin }) {
  const v = [...c.candles.slice(-42).map((k) => k[4]), c.px], lo = Math.min(...v), hi = Math.max(...v)
  const p = v.map((y, i) => `${((i / (v.length - 1)) * 100).toFixed(2)},${(3 + ((hi - y) / (hi - lo || 1)) * 34).toFixed(2)}`).join(' ')
  return <svg className="bt-week" viewBox="0 0 100 40" preserveAspectRatio="none" aria-hidden="true"><polygon points={`0,40 ${p} 100,40`} /><polyline points={p} /></svg>
}

/** 4-hour candles with the prices that matter: where it would open a trade, or where the open one ends. */
function Chart({ name, c, open }: { name: string, c: Coin, open?: Open }) {
  const [ref, w] = useWidth(), [at, setAt] = useState<number | null>(null)
  const H = 340, R = 62, k = c.candles.slice(w < 560 ? -45 : -90)
  const out = open ? wayOut(open, c) : null
  const lines: [string, number, string][] = open
    ? [[open.side > 0 ? 'Bought' : 'Sold short', open.entry, '--fg'], ['Stop', open.stop, '--red'], ...(out === null ? [] : [['Way out', out, '--bt-up'] as [string, number, string]])]
    : [['Buys above', c.high, '--bt-up'], ['Short below', c.low, '--red']]
  const all = [c.px, ...lines.map((l) => l[1]), ...k.flatMap((x) => [x[2], x[3]])], lo = Math.min(...all), hi = Math.max(...all)
  const bw = (w - R) / (k.length + 1), x = (i: number) => (i + 0.5) * bw, y = (v: number) => 24 + ((hi - v) / (hi - lo || 1)) * (H - 74)
  const h = at === null ? null : k[at]
  // labels of lines that nearly touch would cover each other: the lower one goes under its line
  const order = lines.map((l) => l[1]).sort((a, b) => b - a)
  return (
    <section className="ag-box" aria-label={`${name} chart`}>
      <div className="ag-bar"><h2><Mark coin={name} />{name}</h2><span>{h ? `${when(h[0] + BAR)}: closed at ${price(h[4])}, between ${price(h[3])} and ${price(h[2])}` : `4-hour candles, last ${Math.round((k.length * 4) / 24)} days`}</span></div>
      <div ref={ref} className="bt-chart">
        {w > 0 && k.length > 0 && <svg width={w} height={H} role="img" aria-label={`${name} at ${price(c.px)}. ${lines.map((l) => `${l[0]} ${price(l[1])}`).join(', ')}.`}
          onPointerMove={(e) => { const i = Math.floor((e.clientX - e.currentTarget.getBoundingClientRect().left) / bw); setAt(i >= 0 && i < k.length ? i : null) }} onPointerLeave={() => setAt(null)}>
          {h && <rect x={x(at!) - bw / 2} width={bw} y="0" height={H - 24} className="bt-at" />}
          {k.map((b, i) => <g key={b[0]} className={b[4] >= b[1] ? 'up' : 'down'}>
            <path d={`M${x(i)} ${y(b[2])}V${y(b[3])}`} stroke="currentColor" /><rect x={x(i) - bw * 0.34} width={bw * 0.68} y={y(Math.max(b[1], b[4]))} height={Math.max(1, Math.abs(y(b[1]) - y(b[4])))} fill="currentColor" />
          </g>)}
          {k.map((b, i) => new Date(b[0]).getHours() < 4 && new Date(b[0]).getDate() % 3 === 0 && x(i) > 20 && x(i) < w - R - 20 && <text key={b[0]} x={x(i)} y={H - 6} textAnchor="middle">{day(b[0])}</text>)}
          {lines.map(([n, v, color]) => <g key={n} style={{ color: `var(${color})` }}>
            <path d={`M0 ${y(v)}H${w - R}`} stroke="currentColor" strokeDasharray="5 5" /><text x="2" y={y(v) + (v === order[0] ? -7 : 17)} className="bt-line">{n} {price(v)}</text>
          </g>)}
          <path d={`M${x(k.length - 1)} ${y(c.px)}H${w - R}`} stroke="var(--fg)" /><rect x={w - R + 2} y={y(c.px) - 12} width={R - 2} height="24" rx="7" fill="var(--fg)" /><text x={w - R / 2 + 1} y={y(c.px) + 4.5} textAnchor="middle" className="bt-now">{price(c.px)}</text>
        </svg>}
      </div>
    </section>
  )
}

function Money({ s }: { s: Solo }) {
  const [ref, w] = useWidth(), H = 200, R = 62, e = s.equity
  const vs = [s.begin, ...e.map((p) => p[1])], lo = Math.min(...vs) - 0.5, hi = Math.max(...vs) + 0.5, a = e[0]?.[0] ?? 0, b = e[e.length - 1]?.[0] ?? 0
  const x = (t: number) => ((t - a) / (b - a || 1)) * (w - R - 6), y = (v: number) => 12 + ((hi - v) / (hi - lo)) * (H - 50), p = e.map((q) => `${x(q[0]).toFixed(1)},${y(q[1]).toFixed(1)}`).join(' ')
  return (
    <section className="ag-box" aria-label="Money">
      <div className="ag-bar"><h2>Money</h2><span>Since {day(s.start)}</span></div>
      <div ref={ref} className="bt-chart">
        {e.length < 3 ? <p className="muted">The line starts after three hours.</p> : w > 0 && <svg width={w} height={H} role="img" aria-label={`From ${usd.format(s.begin)} to ${usd.format(s.money)}`}>
          <path d={`M0 ${y(s.begin)}H${w - R}`} stroke="var(--line)" strokeDasharray="5 5" />
          {Math.abs(y(s.begin) - y(s.money)) > 20 && <text x={w - R / 2 + 1} y={y(s.begin) + 4.5} textAnchor="middle">${s.begin}</text>}
          <polyline points={p} fill="none" stroke="var(--fg)" strokeWidth="2" strokeLinejoin="round" />
          <rect x={w - R + 2} y={y(s.money) - 12} width={R - 2} height="24" rx="7" fill="var(--fg)" /><text x={w - R / 2 + 1} y={y(s.money) + 4.5} textAnchor="middle" className="bt-now">{usd.format(s.money)}</text>
          <text x="0" y={H - 6}>{when(a)}</text><text x={w - R - 6} y={H - 6} textAnchor="end">Now</text>
        </svg>}
      </div>
    </section>
  )
}

/** onGone: this account has no bot (a page restored after another account used this browser). */
export function BotsSheet({ onGone }: { onGone: () => void }) {
  const [got, setGot] = useState<{ s: Solo, at: number } | null>(null)
  const [down, setDown] = useState(false)
  const [step, setStep] = useState<string | null>(null)
  const [picked, setPicked] = useState<string | null>(null)
  useEffect(() => {
    let live = true
    const load = () => fetch('/api/bot', { cache: 'no-store' })
      .then((r) => { if (r.status === 404 || r.status === 401) { onGone(); throw new Error('gone') } return r.ok ? r.json() : Promise.reject(new Error(String(r.status))) })
      .then((s: Solo) => { if (live) { setGot({ s, at: Date.now() }); setDown(false) } }, () => live && setDown(true))
    void load()
    // it writes its page every 20 seconds; a hidden tab skips the turn
    const t = setInterval(() => { if (document.visibilityState === 'visible') void load() }, 15_000)
    return () => { live = false; clearInterval(t) }
  }, [onGone])
  const s = got?.s, names = s ? Object.keys(s.coins) : []
  if (!s || !names.length) {
    return <section className="sheet" aria-label="Bot"><div className="plain"><div><h1>Bot</h1>
      <p>{down || got ? 'The bot is not answering. Stash keeps trying.' : 'Loading the bot…'}</p></div></div></section>
  }
  const late = stuck(s, got.at), bad = down || late, lit = bad ? '' : s.open.length ? 'stop exit' : 'scan'
  // the coin the card, the chart and the list agree on: the one clicked, else the open trade's, else the one closest to a trade
  const near = [...names].sort((a, b) => nearest(s.coins[a]).far - nearest(s.coins[b]).far)
  const coin = picked && s.coins[picked] ? picked : s.open[0]?.coin ?? near[0], c = s.coins[coin], held = s.open.find((o) => o.coin === coin)
  const shown = (step ?? (s.open.length ? 'stop' : 'scan')) as Step, total = s.money - s.begin, today = s.money - s.day
  const used = s.open.reduce((sum, o) => sum + o.sz * o.now, 0), out = held ? wayOut(held, c) : null, last = s.checks.find((x) => x.coin === coin)
  const next = nearest(c), move = dayMove(c), buy = plan(c, 1, s.money, used), sell = plan(c, -1, s.money, used)
  return (
    <section className="sheet" aria-label="Bot"><div className="sheet-scroll scroll bt-ground"><div className="ag bt">
      <header className="bt-head">
        <svg viewBox="-28 -17 56 36" aria-hidden="true"><Creature /></svg>
        <div><h1>Solo</h1>
          {bad ? <p className="down">{down ? 'The bot is not answering right now' : `No new prices since ${when(s.beat ?? s.start)}. The bot may be stuck.`}</p>
            : <p><b>Paper money</b><i aria-hidden="true" />{s.open.length ? `In ${s.open.length === 1 ? 'a trade' : `${s.open.length} trades`}` : 'Waiting for a breakout'}<span>4-hour candles, real Hyperliquid prices</span></p>}</div>
        <p className="bt-money"><strong>{usd.format(s.money)}</strong>From {usd.format(s.begin).replace('.00', '')}, {s.n ? <>{s.n} {s.n === 1 ? 'trade' : 'trades'}, <span className="up">{s.won} won</span>, <span className="down">{s.n - s.won} lost</span></> : 'no finished trade yet'}</p>
      </header>
      <section className="ag-box" aria-label="At work">
        <div className="ag-bar"><h2>{bad ? 'Not working' : 'At work'}</h2><span>Next decision at {clock(s.next)}</span></div>
        <div className="bt-crew">
          <div className="bt-side">
            <dl>
              <div><dt>Profit since {day(s.start)}</dt><dd className={tone(total)}>{signed(total)}</dd></div>
              <div><dt>Today</dt><dd className={tone(today)}>{signed(today)}</dd></div>
              <div><dt>In trades</dt><dd className="bl">{usd.format(used)}</dd></div>
              <div><dt>Trades won</dt><dd>{s.n ? `${Math.round((s.won / s.n) * 100)}%` : 'None yet'}</dd></div>
            </dl>
            <div className="ag-now" aria-live="polite"><p key={shown}><b>{STEPS[shown].name}</b><small>{doing(shown, s, clock)}</small></p></div>
          </div>
          <Wheel cast={STEPS} lit={lit} share={gone(s, got.at)} label="Solo" pick={step} onPick={setStep} />
          <div className="bt-pos">
            <div className={'bt-act' + (held ? '' : ' none')}>
              <span><b>{held ? `${long(held)} ${coin}` : coin}</b><small>{held ? `${usd.format(held.sz * held.now)} since ${day(held.open_t)}` : `${next.far.toFixed(1)}% from ${next.side > 0 ? 'buying' : 'going short'}`}</small></span>
              <b>{held ? signed(held.pnl) : price(c.px)}</b>
            </div>
            <div className="bt-card">
              <p><b>Last 7 days</b><span className={move >= 0.05 ? 'up' : move <= -0.05 ? 'down' : ''}>{away(1, 1 + move / 100)} in a day</span></p>
              <Week c={c} />
              {held ? <dl><div><dt>Stop</dt><dd className="down">{price(held.stop)}</dd></div><div><dt>{held.side > 0 ? 'Bought' : 'Sold'}</dt><dd>{price(held.entry)}</dd></div><div><dt>Way out</dt><dd className="up">{out === null ? 'The stop' : price(out)}</dd></div></dl> : <>
                <span className="bt-range" aria-hidden="true"><i style={{ left: `${place(c) * 100}%` }} /></span>
                <dl><div><dt>Short below</dt><dd className="down">{price(c.low)}</dd></div><div><dt>Buys above</dt><dd className="up">{price(c.high)}</dd></div></dl>
                <small>{([['short', sell], ['buy', buy]] as const).map(([what, t]) => t ? `It would ${what === 'buy' ? 'buy for' : 'go short for'} ${usd.format(t.usd).replace(/\.\d+/, '')}, stop at ${price(t.stop)}.` : `Too risky now to ${what === 'buy' ? 'buy' : 'go short'}, it would pass.`)[next.side > 0 ? 1 : 0]}</small>
              </>}
              {last && <small>Last decision at {clock(last.bar + BAR)}: {last.said.charAt(0).toLowerCase() + last.said.slice(1)}</small>}
            </div>
          </div>
        </div>
      </section>
      <div className="bt-two">
        <div className="bt-col"><Chart name={coin} c={c} open={held} /><Money s={s} /></div>
        <div className="bt-col">
          <section className="ag-box bt-list" aria-label="Coins">
            <div className="ag-bar"><h2>Coins</h2><span>Click one to look closer</span></div>
            {names.map((n) => {
              const o = s.open.find((x) => x.coin === n), to = nearest(s.coins[n])
              return (
                <button key={n} type="button" className="bt-coin" aria-pressed={coin === n} onClick={() => setPicked(n)}>
                  <Mark coin={n} /><b>{n}</b><Week c={s.coins[n]} />
                  <span><b>{price(s.coins[n].px)}</b><small className={o ? tone(o.pnl) : ''}>{o ? `${long(o)} ${signed(o.pnl)}` : `${to.far.toFixed(1)}% to ${to.side > 0 ? 'buy' : 'short'}`}</small></span>
                </button>
              )
            })}
          </section>
          <section className="ag-box bt-list" aria-label="Trades">
            <div className="ag-bar"><h2>Trades</h2><span>{s.open.length} open, {s.n} finished</span></div>
            {s.open.length + s.trades.length > 0 && <ol className="bt-trades scroll" tabIndex={0} aria-label="Newest first">
              {s.open.map((t) => <li key={t.id} className="open"><Mark coin={t.coin} /><span><b>{t.coin} {long(t).toLowerCase()}</b><small>{when(t.open_t)}, still open</small></span><b className={tone(t.pnl)}>{signed(t.pnl)}</b></li>)}
              {s.trades.map((t) => <li key={t.id}><Mark coin={t.coin} /><span><b>{t.coin} {long(t).toLowerCase()}</b><small>{when(t.close_t)}. {WHY[t.why] ?? t.why}</small></span><b className={tone(t.pnl)}>{signed(t.pnl)}</b></li>)}
            </ol>}
            <p className="muted bt-note">{s.n ? '' : 'None finished yet. '}Expect three or four a month. On past prices one in three won, up to 14 lost in a row, and a few big winners paid for the rest.</p>
          </section>
        </div>
      </div>
    </div></div></section>
  )
}
