/* The Bot page's data (`page` and `live` in bot/rider.py) and the words the page has for it. */
export type Candle = [t: number, open: number, high: number, low: number, close: number]
/** Three accounts: the bot's own, the owner's, and the copies of the whales. */
export type Who = 'bot' | 'you' | 'whale'
/** `candles` are hourly, for the chart. `high` and `low`: a 15-minute candle that closes beyond them opens a trade, if `trend` (30 days) agrees. `out_…`: one beyond them ends it. */
export type Coin = { candles: Candle[], high: number, low: number, out_high: number, out_low: number, atr: number, trend: number }
export type Open = { id: number, who: Who, coin: string, side: 1 | -1, open_t: number, entry: number, sz: number, stop: number | null }
export type Closed = Open & { close_t: number, exit: number, pnl: number, why: string }
/** `made`: what its copy made, as a share; null while that is open or when there was no room for one. */
export type Move = { id: number, t: number, whale: string, past: number, coin: string, side: 1 | -1, usd: number, px: number, trade: number | null, made: number | null }
export type Page = {
  rev: number, start: number, begin: number, paused: boolean, day: Partial<Record<Who, number>>, done: Record<Who, { n: number, won: number }>,
  open: Open[], trades: Closed[], coins: Record<string, Coin>, checks: { coin: string, bar: number, said: string }[],
  equity: Record<Who, [t: number, v: number][]>, whales: { n: number, lean: Record<string, [long: number, short: number]>, avg: number | null, moves: Move[] },
}
/** What moves every three seconds. `answers`: by an ask's key, what went wrong with it, or null. */
export type Live = { rev: number, beat: number, px: Record<string, number>, money: Record<Who, number>, pnl: Record<string, number>, answers: Record<string, string | null> }
export type Step = 'scan' | 'signal' | 'check' | 'size' | 'trade' | 'stop' | 'exit' | 'whale'

/** One candle of the rule. The bot dates each by its start and decides at its end. */
export const BAR = 9e5
/** How many copies it takes before the whales' score says anything. */
export const ENOUGH = 200
export const why = (t: Closed) => ({ stop: 'Hit its stop', turned: 'The move turned', you: 'You closed it', liquidated: 'Liquidated, too little money left', time: t.who === 'whale' ? '4 hours were over' : '10 days were over' })[t.why] ?? t.why

const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' })
const short = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', notation: 'compact', maximumFractionDigits: 1 })
/** $1.2M */
export const big = (v: number) => short.format(v)
export const signed = (v: number) => (v > 0.004 ? '+' : v < -0.004 ? '−' : '') + usd.format(Math.abs(v))
export const tone = (v: number) => (v > 0.004 ? 'up' : v < -0.004 ? 'down' : '')
export const percent = (v: number) => `${v >= 0.0005 ? '+' : v <= -0.0005 ? '−' : ''}${Math.abs(v * 100).toFixed(1)}%`
export const price = (v: number) => v.toLocaleString('en-US', v >= 1000 ? { maximumFractionDigits: 0 } : v >= 1 ? { minimumFractionDigits: 2, maximumFractionDigits: 2 } : { maximumSignificantDigits: 4 })
export const long = (t: { side: number }) => (t.side > 0 ? 'Long' : 'Short')
const clamp = (v: number) => Math.max(0, Math.min(1, v))

/** It looks every three seconds: two minutes without one, and it is stuck though its page answers. */
export const stuck = (l: Live, now: number) => now - l.beat > 12e4
/** Where the price stands between the two breakouts, 0 to 1. */
export const place = (c: Coin, px: number) => (c.high > c.low ? clamp((px - c.low) / (c.high - c.low)) : 0.5)
/** How much of the running candle is over, and when it ends. */
export const gone = (now: number) => (now % BAR) / BAR
export const next = (now: number) => now - (now % BAR) + BAR
/** The price a candle has to end beyond for the bot's trade to close, or null while its stop is nearer and comes first. */
export const wayOut = (p: Open, c: Coin) => { const v = p.side > 0 ? c.out_low : c.out_high; return p.who === 'bot' && p.stop !== null && p.side * (v - p.stop) > 0 ? v : null }
/** The breakout the bot would take, the one with the trend, and how far off it is in percent. */
export const nearest = (c: Coin, px: number) => c.trend < 0 ? { side: -1 as const, at: c.low, far: Math.max(0, (1 - c.low / px) * 100) } : { side: 1 as const, at: c.high, far: Math.max(0, (c.high / px - 1) * 100) }
/** How far the price moved in the last day, as a share. */
export const dayMove = (c: Coin, px: number) => { const was = c.candles[c.candles.length - 25]; return was ? px / was[4] - 1 : 0 }
/** The trade that breakout would open, with rider.py's numbers: a stop five average candles away, half a percent of the money lost there, costs
    included, at most what the open ones (`used`) leave of 3 times the money. null when it would be under Hyperliquid's $10. */
export function plan(c: Coin, px: number, money: number, used = 0) {
  const { side, at } = nearest(c, px), far = 5 * c.atr, usd = Math.min((money * 0.005) / (far / at + 0.0011), money * 3 - used)
  return usd < 10 ? null : { usd, stop: at - side * far }
}
/** The share of the whales' money in a coin that bets on a rise, or null when they hold none. */
export const lean = ([l, s]: [number, number] = [0, 0]) => (l + s > 0 ? l / (l + s) : null)
const list = (a: string[]) => (a.length > 1 ? `${a.slice(0, -1).join(', ')} and ${a[a.length - 1]}` : a[0] ?? '')

/** What a step does, with today's numbers. */
export function doing(step: Step, s: Page, l: Live, clock: (t: number) => string): string {
  const mine = s.open.filter((p) => p.who === 'bot'), none = !mine.length
  switch (step) {
    case 'scan': return `Reads the prices of ${Object.keys(s.coins).length} coins every 3 seconds. ${s.paused ? 'It is paused and opens nothing new.' : `It decides when a 15-minute candle closes, next at ${clock(next(l.beat))}.`}`
    case 'signal': return 'Buys when a candle closes above the highest price of the last 5 days, and bets on a fall when one closes below the lowest.'
    case 'check': {
      const up = Object.keys(s.coins).filter((k) => s.coins[k].trend > 0).length
      return `Says no when the last 30 days went the other way. Now ${up} of ${Object.keys(s.coins).length} coins are up, so ${up === 1 ? 'that one' : 'those'} it may only buy, the others only short.`
    }
    case 'size': return `Risks half a percent of the money on a trade, now ${usd.format(l.money.bot / 200)}. All trades together are at most 3 times the money.`
    case 'trade': return none ? 'Opens and closes the trades, on paper only. The bot has none open.' : `The bot holds ${list(mine.map((p) => `${p.coin} ${long(p).toLowerCase()} for ${usd.format(p.entry * p.sz)}`))}, on paper.`
    case 'stop': {
      const kept = s.open.filter((p) => p.stop !== null)
      return kept.length ? `Closes ${list(kept.map((p) => `${p.coin} at ${price(p.stop!)}`))} if the price gets there. It looks every 3 seconds.` : 'Ends a trade that goes wrong, looking every 3 seconds. Nothing to guard now.'
    }
    case 'exit': {
      const outs = mine.flatMap((p) => { const c = s.coins[p.coin], v = c && wayOut(p, c); return v ? [`${p.coin} when a candle ends ${p.side > 0 ? 'under' : 'over'} ${price(v)}`] : [] })
      return none ? 'Lets a winner run until it turns, 10 days at most.' : outs.length ? `Closes ${list(outs)}, or after 10 days.` : `Lets ${list(mine.map((p) => p.coin))} run, 10 days at most. For now the stop is nearer.`
    }
    case 'whale': return `Looks once a minute at what ${s.whales.n || 'the'} top traders hold. Each new position over $100k is copied for $10 in an account of its own, to see if that pays.`
  }
}
