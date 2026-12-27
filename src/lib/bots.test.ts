import assert from 'node:assert/strict'
import { away, BAR, dayMove, doing, gone, nearest, place, plan, price, signed, stuck, type Solo } from './bots.ts'

const T = 1_798_329_600_000
const coin = { px: 150, candles: [], high: 200, low: 100, out_high: 190, out_low: 120 }
const s: Solo = { start: T, beat: T, money: 100, begin: 100, n: 0, won: 0, day: 101, next: T + BAR, open: [], trades: [], coins: { BTC: coin, ETH: coin, SOL: coin }, checks: [], equity: [] }
const at = () => '09:00'

assert.equal(place(coin), 0.5)
assert.equal(place({ ...coin, px: 250 }), 1, 'beyond the range stays on the bar')
assert.equal(place({ ...coin, high: 100 }), 0.5, 'no range is no crash')
assert.equal(gone(s, T + BAR / 4), 0.25)
assert.equal(gone(s, T + 2 * BAR), 1)
assert.equal(stuck(s, T + 2e5), false)
assert.equal(stuck(s, T + 4e5), true)
assert.equal(stuck({ ...s, beat: null }, T + 4e5), true, 'a bot that never looked is stuck too')
assert.deepEqual([away(100, 103.8), away(100, 90)], ['+3.8%', '−10.0%'])
assert.deepEqual([price(49190.5), price(59.9325), price(0.0037521)], ['49,191', '59.93', '0.003752'])
assert.deepEqual([signed(1.5), signed(-2), signed(0.001)], ['+$1.50', '−$2.00', '$0.00'])

assert.match(doing('scan', s, at), /BTC, ETH and SOL .* next at 09:00/)
assert.match(doing('day', s, at), /Today: −\$1\.00/)
assert.match(doing('stop', s, at), /Nothing to guard/)
const held = { ...s, open: [{ id: 1, coin: 'BTC', side: 1 as const, open_t: T, entry: 150, sz: 0.2, stop: 140, now: 150, pnl: 0 }, { id: 2, coin: 'ETH', side: -1 as const, open_t: T, entry: 150, sz: 0.2, stop: 160, now: 150, pnl: 0 }] }
assert.equal(doing('stop', held, at), 'Closes BTC at 140.00 and ETH at 160.00 if the price gets there.')
assert.equal(doing('exit', held, at), 'Lets BTC and ETH run, 30 days at most. For now the stop is nearer.')
const tight = { ...held, coins: { ...s.coins, BTC: { ...coin, out_low: 145 }, ETH: { ...coin, out_high: 155 } } }
assert.equal(doing('exit', tight, at), 'Closes BTC when a candle ends under 145.00 and ETH when a candle ends over 155.00, or after 30 days.', 'a long leaves below, a short above')

// what the next trade would be: every candle 2 wide, so the stop is 6 from the breakout at 200
const calm = { ...coin, candles: Array.from({ length: 20 }, (_, i): [number, number, number, number, number] => [T + i * BAR, 150, 151, 149, 150]) }
const buy = plan(calm, 1, 100)!, short = plan(calm, -1, 100)!
assert.equal(buy.stop, 194)
assert.ok(Math.abs(buy.usd * (6 / 200 + 0.001) - 1) < 1e-9, 'the stop costs 1% of the money')
assert.equal(short.stop, 106, 'a short has its stop above')
assert.equal(plan({ ...calm, low: 40 }, -1, 100), null, 'a stop over 12% away is refused')
assert.equal(plan(coin, 1, 100), null, 'too few candles')
assert.equal(plan(calm, 1, 100, 285)!.usd, 15, 'no more than the open trades leave')
assert.equal(plan(calm, 1, 100, 295), null, 'under the least there is to trade')
assert.equal(dayMove({ ...calm, px: 153 }).toFixed(1), '2.0')

// the breakout a price is closer to, never less than nothing away
assert.deepEqual([105, 92, 111].map((px) => { const n = nearest({ ...coin, px, high: 110, low: 90 }); return [n.side, +n.far.toFixed(1)] }), [[1, 4.8], [-1, 2.2], [1, 0]])
