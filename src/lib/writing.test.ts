// npm test — the Writing page's patterns: the same habit in different sentences counts as one
import assert from 'node:assert/strict'
import { patternOf, patterns, type Kept } from './writing.ts'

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
console.log('writing ok')
