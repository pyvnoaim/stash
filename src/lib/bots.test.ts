// npm test — the Bots page's sums: strategies against random, and who is about to die
import assert from 'node:assert/strict'
import { perTrade, verdict, warning } from './bots.ts'

const b = (strategy: string, trades: number, avg: number, x = {}) => ({ team: 'fast' as const, strategy, alive: true, pnl: 99, trades, avg, pos: null, born: 0, last: 0, ...x })
const of = perTrade([
  b('trend', 10, -1), b('trend', 30, 0, { alive: false, avg: undefined, pnl: -30 }), b('trend', 50, 9, { team: 'slow' }),
  b('random', 30, -0.5), b('scanner', 30, -0.4), b('funding', 29, 5), b('breakout', 0, 0),
], 'fast')
assert.deepEqual(of.get('trend'), { n: 40, avg: -1 }, 'the dead count, an open trade and the other team do not')
assert.deepEqual(['trend', 'scanner', 'funding', 'random', 'breakout'].map((s) => verdict(of, s)), ['behind random', 'ahead of random', 'too early', 'the one to beat', ''])
assert.equal(verdict(perTrade([b('trend', 40, 1), b('random', 12, 1)], 'fast'), 'trend'), 'random has too few')

assert.match(warning(b('meanrev', 14, -2.2), 0, -0.66), /^in danger: no better/)
assert.match(warning(b('meanrev', 15, -0.66), 0, -0.66), /^doomed: no better/, 'as good as random is not enough')
assert.equal(warning(b('meanrev', 18, -0.06), 0, -0.66), '')
assert.equal(warning(b('random', 18, -2), 0, -0.66), '', 'random is the yardstick')
assert.equal(warning(b('meanrev', 18, -2, { team: 'slow' }), 0, -0.66), '', 'the slow team has no such rule')
assert.equal(warning(b('meanrev', 18, -2), 0, null), '')
assert.match(warning(b('random', 30, -2), 0, -0.66), /^doomed: loses/)
assert.match(warning(b('trend', 1, 1), 11 * 864e5, null), /^starving: no trade for 11/)
console.log('bots ok')
