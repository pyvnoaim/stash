// npm test — what a month of subscriptions costs, and the picture a name gets
import assert from 'node:assert/strict'
import type { Sub } from './core.ts'
import { logoOf } from './logos.ts'
import { addMonths, anchorOn, chargesIn, daysIn, kindOf, sumOf } from './subs.ts'

const sub = (p: Partial<Sub>): Sub => ({ id: 'x', kind: 'expense', name: 'x', cost: 10, cycle: 'monthly', due: null, ...p })
const days = (s: Sub, m: string) => chargesIn([s], m).map((c) => c.day)

assert.equal(addMonths('2026-12', 1), '2027-01')
assert.equal(addMonths('2027-01', -1), '2026-12')
assert.equal(addMonths('2026-12', -12), '2025-12')
assert.equal(daysIn('2028-02'), 29)

assert.deepEqual(days(sub({}), '2026-12'), [])                                                        // no date, not on the calendar
assert.deepEqual(days(sub({ due: '2026-12-31' }), '2027-04'), ['2027-04-30'])                          // the 31st in a short month
assert.deepEqual(days(sub({ due: '2027-01-28' }), '2027-02'), ['2027-02-28'])                          // a Sunday stays one
assert.deepEqual(days(sub({ due: '2026-12-27', cycle: 'yearly' }), '2026-12'), ['2026-12-27'])
assert.deepEqual(days(sub({ due: '2026-12-02', cycle: 'weekly' }), '2026-12').length, 5)
assert.deepEqual(days(sub({ due: '2026-12-29', cycle: 'yearly' }), '2027-06'), [])
assert.equal(sumOf(chargesIn([sub({ due: '2026-12-10' }), sub({ due: '2026-12-03', cost: 2.5 })], '2026-12')), 12.5)

for (const [name, kind] of [['Internet (Telekom)', 'net'], ['Autoversicherung', 'car'], ['Krankenversicherung', 'health'], ['ETF Sparplan', 'saving'], ['Claude', 'ai'], ['iCloud 50GB', 'cloud'],
  ['Adresse Mieten', 'address'], ['Handyvertrag', 'phone'], ['Gehalt', 'income'], ['Soundcloud', 'music'], ['Automation', 'other'], ['', 'other']]) assert.equal(kindOf(name), kind, name)

// a logo only where the name says the brand
for (const [name, color] of [['Netflix', '#e50914'], ['X Premium (ritual)', '#3a3a3d'], ['Internet (Telekom)', '#e20074'], ['iCloud 50GB', '#3693f3'], ['Gym', undefined], ['Netto', undefined], ['Xbox', undefined], ['X-Mas Sparen', undefined], ['Prime Energy', undefined], ['Prime Video', '#ff9900'], ['X', '#3a3a3d'], ['DAZN', '#3a3a3d'], ['Mom', undefined], ['', undefined]]) assert.equal(logoOf(name!)?.color, color, name)
assert.notEqual(logoOf('YouTube Music')?.path, logoOf('YouTube')?.path)

// moved on a later page: it still runs from where it did
const T = '2026-12-25'
assert.equal(anchorOn(sub({ due: '2026-12-10' }), '2027-03-12', T), '2026-11-12')
assert.equal(anchorOn(sub({ due: '2026-12-10' }), '2026-12-04', T), '2026-12-04')
assert.equal(anchorOn(sub({}), '2027-03-31', T), '2026-12-31')                                          // the next one from today, over the 31st February lacks
assert.equal(anchorOn(sub({ cycle: 'yearly' }), '2027-07-14', T), '2027-07-14')
assert.equal(anchorOn(sub({ cycle: 'quarterly' }), '2027-05-10', T), '2027-02-10')
assert.equal(anchorOn(sub({ cycle: 'weekly' }), '2027-01-06', T), '2026-12-30')
assert.deepEqual(days(sub({ due: anchorOn(sub({ due: '2026-12-10' }), '2027-03-12', T) }), '2027-01'), ['2027-01-12'])
