import assert from 'node:assert/strict'
import { BAR, big, dayMove, doing, gone, lean, nearest, next, percent, place, plan, price, signed, stuck, wayOut, why, type Closed, type Coin, type Live, type Open, type Page } from './bots.ts'

const T = 1_798_329_600_000
const coin: Coin = { candles: Array.from({ length: 30 }, (_, i) => [T + i * 36e5, 150, 151, 149, 150]), high: 200, low: 100, out_high: 190, out_low: 120, atr: 2, trend: 1 }
const both = { n: 0, won: 0 }
const s: Page = {
  rev: 1, start: T, begin: 100, paused: false, day: { bot: 101 }, done: { bot: both, you: both, whale: both }, open: [], trades: [], coins: { BTC: coin, ETH: { ...coin, trend: -1 } }, checks: [],
  equity: { bot: [], you: [], whale: [] }, whales: { n: 100, lean: {}, avg: null, moves: [] },
}
const l: Live = { rev: 1, beat: T + 1000, px: { BTC: 150, ETH: 150 }, money: { bot: 100, you: 100, whale: 100 }, pnl: {}, answers: {} }
const at = (t: number) => String((t - T) / 6e4)

assert.equal(place(coin, 150), 0.5)
assert.equal(place(coin, 250), 1, 'beyond the range stays on the bar')
assert.equal(place({ ...coin, high: 100 }, 150), 0.5, 'no range is no crash')
assert.deepEqual([gone(T + BAR / 4), next(T), next(T + 1)], [0.25, T + BAR, T + BAR])
assert.deepEqual([stuck(l, T + 6e4), stuck(l, T + 2e5)], [false, true])
assert.deepEqual([price(49190.5), price(59.9325), price(0.0037521)], ['49,191', '59.93', '0.003752'])
assert.deepEqual([signed(1.5), signed(-2), signed(0.001)], ['+$1.50', '−$2.00', '$0.00'])
assert.deepEqual([percent(0.012), percent(-0.1), percent(0.0001), big(1_250_000)], ['+1.2%', '−10.0%', '0.0%', '$1.3M'])

// only the breakout with the trend counts, never less than nothing away
const near = nearest(coin, 160), down = nearest(s.coins.ETH, 125)
assert.deepEqual([near.side, near.far, down.side, +down.far.toFixed(6)], [1, 25, -1, 20])
assert.equal(nearest(coin, 210).far, 0)
assert.equal(dayMove(coin, 153).toFixed(2), '0.02')
assert.equal(dayMove({ ...coin, candles: [] }, 153), 0)

// the next trade, as rider.py would size it: the stop ten below the breakout at 200
const buy = plan(coin, 150, 1000)!
assert.equal(buy.stop, 190)
assert.ok(Math.abs(buy.usd * (10 / 200 + 0.0011) - 5) < 1e-9, 'the stop costs half a percent of the money')
assert.equal(plan(s.coins.ETH, 150, 1000)!.stop, 110, 'a short has its stop above')
assert.equal(plan(coin, 150, 100), null, 'under the least there is to trade')
assert.equal(plan(coin, 150, 1000, 2950)!.usd, 50, 'no more than the open trades leave')

assert.deepEqual([lean([3, 1]), lean([0, 0]), lean(undefined)], [0.75, null, null])

const p = (o: Partial<Open>): Open => ({ id: 1, who: 'bot', coin: 'BTC', side: 1, open_t: T, entry: 150, sz: 0.2, stop: 140, ...o })
assert.equal(wayOut(p({}), coin), null, 'the stop is nearer')
assert.equal(wayOut(p({ stop: 110 }), coin), 120)
assert.equal(wayOut(p({ stop: 110, who: 'you' }), coin), null, 'your own trade has only its stop')
assert.match(doing('scan', s, l, at), /2 coins .* next at 15\./)
assert.match(doing('scan', { ...s, paused: true }, l, at), /paused/)
assert.match(doing('check', s, l, at), /1 of 2 coins are up, so that one/)
assert.match(doing('stop', s, l, at), /Nothing to guard/)
const held = { ...s, open: [p({ stop: 110 }), p({ coin: 'ETH', side: -1, stop: 160, who: 'you' }), p({ who: 'whale', stop: null })] }
assert.match(doing('stop', held, l, at), /^Closes BTC at 110\.00 and ETH at 160\.00 if/, 'whale copies have no stop')
assert.equal(doing('exit', held, l, at), 'Closes BTC when a candle ends under 120.00, or after 10 days.')
assert.match(doing('trade', held, l, at), /holds BTC long for \$30\.00, on paper/)
const shut = (o: Partial<Closed>) => why({ ...p({}), close_t: T, exit: 1, pnl: 1, why: 'time', ...o })
assert.deepEqual([shut({}), shut({ who: 'whale' }), shut({ why: 'you' }), shut({ why: 'liquidated' })], ['10 days were over', '4 hours were over', 'You closed it', 'Liquidated, too little money left'])
