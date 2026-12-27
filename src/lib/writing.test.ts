// npm test — the Writing page's patterns: the same habit in different sentences counts as one
import assert from 'node:assert/strict'
import { answered, drills, dueOf, gapOf, patternOf, patterns, prose, sameSentence, type Kept } from './writing.ts'

assert.equal(patternOf('until friday', 'by Friday'), 'until → by')
assert.equal(patternOf('until monday', 'by Monday'), 'until → by')
assert.equal(patternOf('for discuss', 'to discuss'), 'for → to')
assert.equal(patternOf('I am agree', 'I agree'), '"am" too much')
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

// the gap: only what was wrong, always something to write
assert.deepEqual(gapOf('can you send it until friday?', 'Can you send it by Friday?'), { before: 'can you send it', wrong: 'until', right: 'by', after: 'Friday?' })
assert.deepEqual(gapOf('you can hear it from tone', 'you can hear it from the tone'), { before: 'you can hear it', wrong: 'from', right: 'from the', after: 'tone' })
assert.deepEqual(gapOf('i am agree with you.', 'i agree with you.'), { before: '', wrong: 'i am', right: 'i', after: 'agree with you.' })
assert.deepEqual(gapOf('this is to much.', 'this is too much.'), { before: 'this is', wrong: 'to', right: 'too', after: 'much.' })
assert.deepEqual(gapOf('it depends of.', 'it depends on it.'), { before: 'it depends', wrong: 'of', right: 'on it', after: '.' })
// right comes back later and later, wrong tomorrow
{
  const now = new Date(2026, 11, 27, 15).getTime(), at = (n: number) => new Date(2026, 11, 27 + n).getTime()
  let log = answered({}, 'a', true, now)
  assert.equal(log.a.due, at(3))
  log = answered(answered(log, 'a', true, now), 'a', true, now)
  assert.equal(log.a.due, at(30))
  assert.ok(answered(log, 'a', true, now).a.due > at(100000), 'learned')
  assert.deepEqual(answered(log, 'a', false, now).a, { right: 0, due: at(1) })
  const list = ['a', 'b'].map((key) => ({ key, ids: [], sentence: '', fixed: '', why: [] }))
  assert.deepEqual(dueOf(list, log, now).map((d) => d.key), ['b'])
}

// a note as prose: the same length, only the words left
{
  const t = '## Head line here\n- [ ] we **make** a party [[Kova]] #todo @2026-12-04\n```\nlet x = 1\n```\nsee https://a.b/c now\n> a quote 😀 of it'
  const p = prose(t)
  assert.equal(p.length, t.length)
  assert.equal(p.replace(/\s+/g, ' ').trim(), 'we make a party Kova a quote 😀 of it')
  assert.equal(p.indexOf('party'), t.indexOf('party'))
}
assert.equal(prose('the maps key is AIzaSyB12__kd93Jx81mQpZr7TtLw0aVb for now').trim(), '')
assert.equal(prose('the key is q8Zr+1xT/9b**Lm4Vw7Y= for now').trim(), '')
assert.notEqual(prose('call him @2026-12-28 about **the trip**').trim(), '')
// a note that names a password or key anywhere is not checked at all, however it is written
for (const t of ['# Wifi password\n\nit is hunter for now', '# Passwords\n## Router\nit is hunter for now', 'my password:\n---\nit is hunter for now', 'Wifi password\n=====\nit is hunter', '  # Passwords\none is hunter\nand one is summer',
  '#password for the router\nit is hunter', 'my pass**word** changed\nit is hunter', 'my pass*word* changed\nit is hunter', '# Passwörter\nthe first one is hunter', '# Passwo\u0308rter\nit is hunter', '# Zugangsdaten\nit is hunter', '# Logins\nit is hunter',
  'the *token*: hunter for now', 'the _pin_ is hunter for now', '## API keys\nthe first one is for maps', '# Pins\nit is hunter', 'set DB_PASSWORD=hunter in the env file', 'we go on friday\nand the password is hunter'])
  assert.equal(prose(t).trim(), '', t)
assert.equal(prose('# Pins\na😀b').length, 11, 'the same length')
for (const t of ['# Keyboard\nthe keys feel good', 'we are spinning since an hour', 'i will pass on this one', 'the token limit depend of the plan']) assert.notEqual(prose(t).trim(), '', t)
assert.equal(prose('the maps one is AIzaSyB12kd93Jx81mQpZr7TtLw0aVb\nwe go on friday\nits other half is hunter').trim(), '', 'nor a note with a key in it')
for (const t of ['fix src/app8/bots.tsx\n\nand then\nwe goes home', 'see https://a.b/c1d2e3f4g5h6i7j8k9\nwe goes home', 'the branch is feature-2026-12-search\n\nand then\nwe goes home']) assert.ok(prose(t).includes('we goes home'), t)
