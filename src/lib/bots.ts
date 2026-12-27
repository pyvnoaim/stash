/* The bots' own rules (~/dev/hyperevo, evo.py and live.py), as the Bots page needs them. */
export type Team = 'slow' | 'fast'
type Scored = { team?: Team, strategy: string, alive: boolean, pnl: number, trades: number, avg?: number }
type Judged = Scored & { pos: unknown, born: number, last?: number | null }

/** Under this many trades an average says nothing, the random bots' included. */
export const ENOUGH = 30
/** What a bot needs before it may trade real money, besides beating the random bots. */
export const LIVE_TRADES = 50

/** Each strategy's average per finished trade in one team, of every bot it ever had. */
export function perTrade(bots: Scored[], team: Team) {
  const sum = new Map<string, { n: number, avg: number }>()
  for (const b of bots) {
    if ((b.team ?? 'slow') !== team || !b.trades) continue
    const s = sum.get(b.strategy) ?? { n: 0, avg: 0 }
    // the living count an open trade in their money, but not in `avg`
    const total = s.avg * s.n + (b.alive && b.avg !== undefined ? b.avg * b.trades : b.pnl)
    s.n += b.trades
    s.avg = total / s.n
    sum.set(b.strategy, s)
  }
  return sum
}

/** How a strategy stands against the random bots of its team. */
export function verdict(of: Map<string, { n: number, avg: number }>, strategy: string) {
  const s = of.get(strategy), r = of.get('random')
  if (!s) return ''
  if (s.n < ENOUGH) return 'too early'
  if (strategy === 'random') return 'the one to beat'
  if (!r || r.n < ENOUGH) return 'random has too few'
  return s.avg > r.avg ? 'ahead of random' : 'behind random'
}

/** What a living bot is about to die of. `bar`: the random bots' average in its team, once they have enough trades. */
export function warning(b: Judged, now: number, bar: number | null) {
  const avg = b.avg ?? 0, idle = Math.floor((now - (b.last || b.born)) / 864e5)
  const worse = b.team === 'fast' && b.strategy !== 'random' && bar !== null && avg <= bar
  return worse && b.trades >= 15 ? 'doomed: no better than random, dies at the next daily check'
    : b.trades >= 30 && avg < 0 ? 'doomed: loses on average, dies at the next daily check'
      : worse && b.trades >= 10 ? 'in danger: no better than random, judged at 15 trades'
        : b.trades >= 22 && avg < 0 ? 'in danger: losing on average, judged at 30 trades'
          : !b.pos && idle >= 10 ? `starving: no trade for ${idle} days, dies at 14` : ''
}

/** The two experiments beside the teams (twinshelf.py and census.py in ~/dev/hyperevo), as their `page()` sends them. */
export type Shelf = {
  start: number, days: number, fills: number, need_fills: number, bps: number, need_bps: number, net: number, cost: number, no_top3?: number,
  updates: number, open: number, seen: number | null, result: 'passed' | 'failed' | null,
}
export type Census = {
  phase: 'collect' | 'screen' | 'half' | 'full' | 'done', start: number, collect_ms: number, days: number, claims: number, target: number,
  seen: number, wallets: number, first: number | null, due: number | null, result: 'passed' | 'failed' | null, best: string | null, best_bps: number | null,
}
/** `value` on the right, `done` from 0 to 1 for the bar, `facts` under it. `bad` is a problem or a loss. */
export type Progress = { what: string, value: string, tone: '' | 'up' | 'down', done: number, facts: string, bad?: boolean }

const DAY = 864e5
const clamp = (v: number) => Math.max(0, Math.min(1, v))
const count = (n: number) => n.toLocaleString('en-US')
/** Basis points as a percentage: 15 is +0.15%. */
export const percent = (bps: number) => {
  const v = (Math.abs(bps) / 100).toFixed(2)
  return (v === '0.00' ? '' : bps > 0 ? '+' : '−') + v + '%'
}
const dayOf = (start: number, now: number, days: number) => Math.max(1, Math.min(days, Math.floor((now - start) / DAY) + 1))

export function shelfProgress(s: Shelf, now: number): Progress {
  const over = now >= s.start + s.days * DAY
  const what = s.result ? `Finished after ${s.days} days` : over ? (s.open ? 'Time is up, closing the last trades' : 'Time is up, adding up the result') : `Day ${dayOf(s.start, now, s.days)} of ${s.days}`
  const done = clamp((now - s.start) / (s.days * DAY))
  // it writes prices every minute: ten without one, and it is stuck
  if (!s.result && !over && now - (s.seen ?? s.start) > 6e5) return { what, value: 'Not recording', tone: 'down', done, facts: 'No new prices for over ten minutes.', bad: true }
  const need = `Needs ${s.need_fills} fills and ${percent(s.need_bps)} each`
  if (!s.updates && !s.result && !over) return { what, value: 'Warming up', tone: '', done, facts: `First orders come after an hour of prices. ${need}.` }
  // the third rule, named when it alone is what failed: luck in a few fills is not an edge
  const lucky = s.result === 'failed' && s.fills >= s.need_fills && s.bps >= s.need_bps
  return {
    what, done,
    value: s.result ? (s.result === 'passed' ? 'Passed' : 'Failed') : s.fills ? `${percent(s.bps)} per fill` : 'No fills yet',
    tone: s.result ? (s.result === 'passed' ? 'up' : 'down') : s.fills ? (s.bps > 0 ? 'up' : s.bps < 0 ? 'down' : '') : '',
    facts: `${s.fills} ${s.fills === 1 ? 'fill' : 'fills'}${s.result && s.fills ? `, ${percent(s.bps)} each` : ''}${s.open ? `, ${s.open} open` : ''}. ${lucky ? 'Without its 3 best fills it made no money' : `${need} after costs`}.`,
  }
}

export function censusProgress(c: Census, now: number): Progress {
  const claims = `${c.claims} bots each bet on one kind of trader`
  if (c.phase === 'collect') return { what: 'Step 1 of 3, finding wallets', value: `${count(c.seen)} found`, tone: '', done: clamp((now - c.start) / c.collect_ms), facts: `Listens to live trades for a day. ${claims}.` }
  if (c.phase === 'screen') return { what: 'Step 2 of 3, picking wallets', value: `${count(c.wallets)} of ${count(c.target)}`, tone: '', done: clamp(c.wallets / c.target), facts: `A random pick of ordinary traders. ${claims}.` }
  if (c.phase === 'done') {
    return {
      what: `Finished after ${c.days} days`, value: c.result === 'passed' ? 'Passed' : 'Failed', tone: c.result === 'passed' ? 'up' : 'down', done: 1,
      facts: c.best ? `Best kind: ${c.best}, ${percent(c.best_bps ?? 0)} of what they traded.` : 'No kind of trader had enough wallets to judge.',
    }
  }
  const due = c.due ? new Date(c.due).toLocaleDateString(undefined, { day: 'numeric', month: 'short' }) : ''
  return {
    what: `Step 3 of 3, day ${dayOf(c.first ?? now, now, c.days)} of ${c.days}`, value: due ? `Verdict ${due}` : 'Watching', tone: '',
    done: clamp((now - (c.first ?? now)) / (c.days * DAY)), facts: `Watching ${count(c.wallets)} wallets. ${claims}.`,
  }
}

/** How many are in plus and in minus, and with how much in all. Less than half a cent either way is neither. */
export function sides(bots: { pnl: number }[]) {
  const up = bots.filter((b) => b.pnl >= 0.005), down = bots.filter((b) => b.pnl <= -0.005), sum = (l: { pnl: number }[]) => l.reduce((n, b) => n + b.pnl, 0)
  return { up: { n: up.length, sum: sum(up) }, down: { n: down.length, sum: sum(down) }, even: bots.length - up.length - down.length }
}
