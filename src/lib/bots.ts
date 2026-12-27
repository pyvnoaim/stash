/* The paper bot's page data (`page` in bot/solo.py) and the words the Bot page has for it. */
export type Candle = [t: number, open: number, high: number, low: number, close: number]
/** `high` and `low`: a candle that closes beyond them opens a trade. `out_…`: one beyond them ends it. */
export type Coin = { px: number, candles: Candle[], high: number, low: number, out_high: number, out_low: number }
type Trade = { id: number, coin: string, side: 1 | -1, open_t: number, entry: number, sz: number, stop: number }
export type Open = Trade & { now: number, pnl: number }
export type Closed = Trade & { close_t: number, exit: number, pnl: number, why: string }
export type Solo = {
  start: number, beat: number | null, money: number, begin: number, n: number, won: number, day: number, next: number,
  open: Open[], trades: Closed[], coins: Record<string, Coin>, checks: { coin: string, bar: number, said: string }[], equity: [t: number, v: number][],
}
export type Step = 'scan' | 'signal' | 'check' | 'size' | 'trade' | 'stop' | 'exit' | 'day'

/** One candle. The bot dates each by its start and decides at its end. */
export const BAR = 4 * 36e5
export const WHY: Record<string, string> = { stop: 'Hit its stop', turned: 'The move turned', time: '30 days were over' }

const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' })
export const signed = (v: number) => (v > 0.004 ? '+' : v < -0.004 ? '−' : '') + usd.format(Math.abs(v))
export const tone = (v: number) => (v > 0.004 ? 'up' : v < -0.004 ? 'down' : '')
export const price = (v: number) => v.toLocaleString('en-US', v >= 1000 ? { maximumFractionDigits: 0 } : v >= 1 ? { minimumFractionDigits: 2, maximumFractionDigits: 2 } : { maximumSignificantDigits: 4 })
export const long = (t: { side: number }) => (t.side > 0 ? 'Long' : 'Short')
const clamp = (v: number) => Math.max(0, Math.min(1, v))

/** It looks every 20 seconds: five minutes without one, and it is stuck though its page answers. */
export const stuck = (s: Solo, now: number) => now - (s.beat ?? s.start) > 3e5
/** Where the price stands between the two breakouts, 0 to 1. */
export const place = (c: Coin) => (c.high > c.low ? clamp((c.px - c.low) / (c.high - c.low)) : 0.5)
/** How much of the running candle is over. */
export const gone = (s: Solo, now: number) => clamp(1 - (s.next - now) / BAR)
/** How far the price has to go to `to`: +3.8%. */
export const away = (px: number, to: number) => `${to >= px ? '+' : '−'}${Math.abs((to / px - 1) * 100).toFixed(1)}%`
/** The price a candle has to end beyond for the open trade to close, or null while its stop is nearer and comes first. */
export const wayOut = (p: Trade, c: Coin) => { const v = p.side > 0 ? c.out_low : c.out_high; return p.side * (v - p.stop) > 0 ? v : null }
/** The breakout the price is closer to, and how far off it is in percent. */
export const nearest = (c: Coin) => { const up = (c.high / c.px - 1) * 100, down = (1 - c.low / c.px) * 100; return up <= down ? { side: 1, far: Math.max(0, up) } : { side: -1, far: Math.max(0, down) } }
/** How far the price moved in the last day, in percent. The candle that closed a day ago is six back. */
export const dayMove = (c: Coin) => { const was = c.candles[c.candles.length - 6]; return was ? (c.px / was[4] - 1) * 100 : 0 }
/** The trade a breakout to `side` would open, with solo.py's numbers: a stop three average candles away, 1% of the money lost there, costs
    included, at most what the open ones (`used`) leave of 3 times the money. null when it would refuse: the stop over 12% away, or under Hyperliquid's $10. */
export function plan(c: Coin, side: 1 | -1, money: number, used = 0) {
  const k = c.candles.slice(-15)
  if (k.length < 15) return null
  const wide = k.slice(1).reduce((sum, b, i) => sum + Math.max(b[2], k[i][4]) - Math.min(b[3], k[i][4]), 0) / 14
  const at = side > 0 ? c.high : c.low, far = 3 * wide, usd = Math.min((money * 0.01) / (far / at + 0.001), money * 3 - used)
  return far / at > 0.12 || usd < 10 ? null : { usd, stop: at - side * far }
}
const list = (a: string[]) => (a.length > 1 ? `${a.slice(0, -1).join(', ')} and ${a[a.length - 1]}` : a[0] ?? '')

/** What a step does, with today's numbers. */
export function doing(step: Step, s: Solo, clock: (t: number) => string): string {
  const none = !s.open.length
  switch (step) {
    case 'scan': return `Reads the prices of ${list(Object.keys(s.coins))} every 20 seconds. It decides when a 4-hour candle closes, next at ${clock(s.next)}.`
    case 'signal': return 'Buys when a candle closes above the highest price of the last 20 days, and bets on a fall when one closes below the lowest.'
    case 'check': return 'Says no when the stop would be over 12% away, holding costs too much, or Bitcoin moved over 3% in the last hour.'
    case 'size': return `Risks 1% of the money on a trade, now ${usd.format(s.money / 100)}. All trades together are at most 3 times the money.`
    case 'trade': return none ? 'Opens and closes the trades, on paper only. Nothing is open.' : `Opened ${list(s.open.map((p) => `${p.coin} ${long(p).toLowerCase()} for ${usd.format(p.entry * p.sz)}`))}, on paper.`
    case 'stop': return none ? 'Ends a trade that goes wrong, looking every 20 seconds. Nothing to guard now.' : `Closes ${list(s.open.map((p) => `${p.coin} at ${price(p.stop)}`))} if the price gets there.`
    case 'exit': {
      const outs = s.open.flatMap((p) => { const v = wayOut(p, s.coins[p.coin]); return v === null ? [] : [`${p.coin} when a candle ends ${p.side > 0 ? 'under' : 'over'} ${price(v)}`] })
      return none ? 'Lets a winner run until it turns, 30 days at most.' : outs.length ? `Closes ${list(outs)}, or after 30 days.` : `Lets ${list(s.open.map((p) => p.coin))} run, 30 days at most. For now the stop is nearer.`
    }
    case 'day': return `No new trades for the rest of the day after losing 3%. Today: ${signed(s.money - s.day)}.`
  }
}
