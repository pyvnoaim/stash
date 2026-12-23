// npm test — the Writing page's patterns: the same habit in different sentences counts as one
import assert from 'node:assert/strict'
import { drills, patternOf, patterns, sameSentence, type Kept } from './writing.ts'

assert.equal(patternOf('until friday', 'by Friday'), 'until → by')
assert.equal(patternOf('until monday', 'by Monday'), 'until → by')
assert.equal(patternOf('for discuss', 'to discuss'), 'for → to')
assert.equal(patternOf('I am agree', 'I agree'), 'am → (nothing)')
assert.equal(patternOf('friday', 'Friday'), 'Capital letters')
assert.equal(patternOf('make a photo', 'take a photo'), 'make → take')

const k = (from: string, to: string): Kept => ({ id: from + to, date: 0, from, to, reason: 'r ' + from })
const p = patterns([k('until friday', 'by Friday'), k('made', 'make'), k('until monday', 'by Monday'), k('i', 'I'), k('friday', 'Friday')])
assert.deepEqual(p.map((x) => [x.rule, x.count]), [['until → by', 2], ['Capital letters', 2]], 'only habits seen twice, most first')
assert.equal(p[0].reason, 'r until friday', 'the first reason seen stands for the habit')

assert.deepEqual(patterns([1, 2].map((date) => ({ ...k('ithe', 'the'), date, reason: '' }))), [], 'a typo is no habit')
assert.deepEqual(patterns([1, 2].map((date) => ({ ...k('recieve', 'receive'), date, typo: true }))), [])

// Practice: a sentence once, with the rules of all its fixes; those of a habit first; old fixes have none
const s = (from: string, to: string, sentence: string, fixed: string, date = 0): Kept => ({ ...k(from, to), date, sentence, fixed })
const d = drills([
  s('make a photo', 'take a photo', 'i make a photo', 'i take a photo', 3),
  s('until friday', 'by friday', 'i am agree, done until friday', 'i agree, done by friday', 1),
  s('am agree', 'agree', 'i am agree, done until friday', 'i agree, done by friday', 1),
  s('until monday', 'by monday', 'ready until monday', 'ready by monday', 2),
  k('until then', 'by then'),
  s('stor', 'store', 'go to the stor', 'go to the store', 9),
  s('done until', 'done by', 'i agree, done until friday', 'i agree, done by friday', 5),
])
assert.deepEqual(d.map((x) => x.sentence), ['ready until monday', 'i am agree, done until friday', 'i make a photo'])
assert.deepEqual(d[1].why, ['r until friday', 'r am agree', 'r done until'], 'fixed part by part is one sentence, asked as first typed')
assert.ok(!d.some((x) => x.sentence === 'go to the stor'), 'a word finished is no mistake')
assert.ok(sameSentence('I agree, done by Friday.', 'i agree done by friday') && !sameSentence('i agree', 'i am agree'))
console.log('writing ok')
