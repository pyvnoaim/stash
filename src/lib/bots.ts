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
