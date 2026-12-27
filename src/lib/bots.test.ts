// npm test — the Bots page's sums: strategies against random, and who is about to die
import assert from 'node:assert/strict'
import { censusProgress, percent, perTrade, shelfProgress, sides, verdict, warning } from './bots.ts'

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

const D = 864e5
const shelf = { start: 0, days: 14, fills: 0, need_fills: 40, bps: 0, need_bps: 15, net: 0, cost: 0, updates: 0, open: 0, seen: 2 * D, result: null }
assert.deepEqual([percent(15), percent(-12.4), percent(0.1)], ['+0.15%', '−0.12%', '0.00%'])
assert.equal(shelfProgress({ ...shelf, seen: 0 }, 3e5).value, 'Warming up')
assert.equal(shelfProgress({ ...shelf, updates: 9 }, 2 * D).value, 'No fills yet')
assert.deepEqual([shelfProgress({ ...shelf, updates: 9, fills: 5, bps: -20 }, 2 * D)].map((p) => [p.what, p.value, p.tone, p.facts]), [['Day 3 of 14', '−0.20% per fill', 'down', '5 fills. Needs 40 fills and +0.15% each after costs.']])
assert.equal(shelfProgress(shelf, 2 * D + 7e5).value, 'Not recording', 'ten minutes without a price')
assert.equal(shelfProgress({ ...shelf, updates: 9, fills: 50, bps: 20, result: 'passed' }, 20 * D).value, 'Passed', 'silence after the end is fine')
assert.equal(shelfProgress({ ...shelf, result: 'failed' }, 20 * D).value, 'Failed', 'never placed an order')
assert.equal(shelfProgress({ ...shelf, updates: 9 }, 15 * D).what, 'Time is up, adding up the result')
assert.equal(shelfProgress({ ...shelf, updates: 9, fills: 50, bps: 20, result: 'failed' }, 20 * D).facts, '50 fills, +0.20% each. Without its 3 best fills it made no money.')
const census = { phase: 'collect' as const, start: 0, collect_ms: D, days: 30, claims: 20, target: 1500, seen: 2400, wallets: 0, first: null, due: null, result: null, best: null, best_bps: null }
assert.deepEqual([censusProgress(census, D / 2)].map((p) => [p.value, p.done]), [['2,400 found', 0.5]])
assert.equal(censusProgress({ ...census, phase: 'half', wallets: 1500, first: 2 * D, due: 33 * D }, 4.5 * D).what, 'Step 3 of 3, day 3 of 30')
assert.equal(censusProgress({ ...census, phase: 'done', result: 'failed', best: 'holds long', best_bps: 3 }, 40 * D).facts, 'Best kind: holds long, +0.03% of what they traded.')

assert.deepEqual(sides([{ pnl: 5 }, { pnl: 2 }, { pnl: 0 }, { pnl: -0.001 }, { pnl: -3 }]), { up: { n: 2, sum: 7 }, down: { n: 1, sum: -3 }, even: 2 })
