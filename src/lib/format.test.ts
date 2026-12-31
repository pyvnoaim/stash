import assert from 'node:assert/strict'
import { BARE_URL, boldSpan, changed, clearTicked, fold, found, plain, snippet, indent, linkSpan, linkTo, setKind, urlCuts, withChildren, wordsIn, initials } from './format.ts'
import { addLines, resolveDay, takeLines } from './notes.ts'

assert.deepEqual(setKind(['a', '', '- b'], 'bullet'), ['- a', '', '- b'])
assert.deepEqual(setKind(['- a', '  - b'], 'bullet'), ['a', '  b'])
assert.deepEqual(setKind(['- a', '- [x] b'], 'task'), ['- [ ] a', '- [x] b'])
assert.deepEqual(setKind(['  - a'], 'heading'), ['## a'])
assert.deepEqual(setKind(['### a'], 'heading'), ['a'])
assert.deepEqual(setKind([''], 'bullet'), ['- '])

assert.deepEqual(wordsIn('- buy milk ', 0, 11), [2, 10])
assert.equal(wordsIn('-  ', 0, 3), null)
assert.deepEqual(boldSpan('a **b** c', 4, 5), { from: 2, to: 7, on: true, plain: 'b' })
assert.deepEqual(boldSpan('a **b** c', 2, 7), { from: 2, to: 7, on: true, plain: 'b' })
assert.deepEqual(boldSpan('**a** b **c**', 0, 13), { from: 0, to: 13, on: false, plain: 'a b c' })
assert.deepEqual(boldSpan('a **b c** d', 4, 5), { from: 2, to: 9, on: true, plain: 'b c' })   // never cut in two
assert.deepEqual(boldSpan('a **b c** d', 0, 5), { from: 0, to: 9, on: false, plain: 'a b c' })
assert.equal(boldSpan('2**3 is 8', 0, 9), null)
assert.equal(boldSpan('a b', 0, 1)!.on, false)

assert.deepEqual(linkSpan('see docs', 4, 8, 'U'), { from: 4, to: 8, insert: '[docs](U)' })
assert.deepEqual(linkSpan('[docs](https://old.com) x', 1, 5, 'U'), { from: 0, to: 23, insert: '[docs](U)' })
assert.equal(linkSpan('[[ideas]]', 2, 7, 'U'), null)
assert.equal(linkSpan('a https://x.y b', 2, 9, 'U'), null)

const list = ['- a', '- b', '  - c', '- d', 'text']
assert.equal(withChildren(list, 1, 1), 2)
assert.deepEqual(indent(list, 1, 1, 1), { to: 2, lines: ['  - b', '    - c'] })
assert.deepEqual(indent(list, 0, 0, 1)!.lines, ['- a'])          // nothing above to hang under
assert.deepEqual(indent(['- a', '  - b'], 1, 1, 1)!.lines, ['  - b'])  // one step under the line above, no more
assert.deepEqual(indent(list, 2, 2, -1)!.lines, ['- c'])
assert.deepEqual(indent(list, 0, 0, -1)!.lines, ['- a'])
assert.equal(indent(list, 4, 4, 1), null)

assert.equal(linkTo('kova.app/x'), 'https://kova.app/x')
assert.equal(linkTo('https://a.b/c_(d)'), 'https://a.b/c_(d%29')
assert.equal(linkTo('hello'), null)
assert.equal(linkTo('javascript:alert(1).de'), null)

// moved with its sub-points, a bullet keeps them under it
assert.equal(addLines('# todo\n\n- x\n', '  - a\n    - b'), '# todo\n\n- x\n- a\n  - b\n')

for (const [a, b] of [['abc', 'abXc'], ['aa', 'aaa'], ['abc', ''], ['', 'x'], ['same', 'same'], ['- a\n- b', '- a\n- b\n- c']]) {
  const c = changed(a, b)
  assert.equal(a.slice(0, c.from) + c.insert + a.slice(c.to), b)
}
assert.deepEqual(changed('- a\n', '- a\n- b\n'), { from: 4, to: 4, insert: '- b\n' })

assert.deepEqual(found('a cat\nCat and dog', 'dog cat'), { at: [[2, 5], [6, 9], [14, 17]], first: 6 })
assert.deepEqual(found('nothing', 'zebra'), { at: [], first: -1 })
assert.deepEqual(found('a b', ' '), { at: [], first: -1 })

assert.deepEqual(clearTicked('- [x] a\n  - more\n- [ ] b\n- [x] c\n  - [ ] open\n- [x] d'), { text: '- [ ] b\n- [x] c\n  - [ ] open', n: 2 })
assert.deepEqual(clearTicked('```\n- [x] a\n```'), { text: '```\n- [x] a\n```', n: 0 })

// found in review: what each of these used to lose or bend
assert.equal(withChildren(['  - c', '- d', '  - e'], 0, 1), 2)
assert.equal(withChildren(['intro', '- a', '  - b'], 0, 1), 2)
assert.deepEqual(indent(['- a', '  - b', '    - c'], 0, 0, -1)!.lines, ['- a', '  - b', '    - c'])
assert.deepEqual(clearTicked('- [x] a\n  ```\n  x\n\n  y\n  ```\n- [x] b\nend'), { text: 'end', n: 2 })
assert.equal(clearTicked('- [x] a\n  ```\n  x').n, 0)   // a fence never closed: hands off
assert.equal(addLines('# todo\n\n- x\n', '  - c\n- d'), '# todo\n\n- x\n- c\n- d\n')
assert.equal(takeLines('# n\n\n- x\n\n#tag\n', '```\n# install\n\nnpm ci\n```'), '# n\n\n- x\n\n```\n# install\n\nnpm ci\n```\n\n#tag\n')
assert.equal(takeLines('# n\n\n- x\n', 'a thought'), '# n\n\n- x\n- a thought\n')
assert.equal(takeLines('# n\n\n- x\n', '## Plan\n- a'), '# n\n\n- x\n\n## Plan\n- a\n')
assert.equal(resolveDay('2026-13-01'), null)
assert.equal(resolveDay('1.13'), null)
assert.equal(resolveDay('2026-02-31'), null)
assert.equal(resolveDay('2026-02-28'), '2026-02-28')

// search: accents, and the line a result shows
assert.equal(fold('Straße MÜLLER é'), 'straße muller e')
assert.deepEqual(found('call Müller', 'muller').at, [[5, 11]])
assert.equal(plain('  - [ ] call **the** [bank](https://x.y) @2026-12-30'), 'call the bank')
assert.equal(snippet('- one\n- [ ] call the **bank**', 'bank'), 'call the bank')
assert.equal(snippet('- one\n- see [docs](https://kova.app)', 'kova'), '- see [docs](https://kova.app)')
assert.equal(snippet('- one', 'zebra'), '')
const far = snippet('word '.repeat(30) + 'zebra crossing', 'zebra')
assert.ok(far.startsWith('…word') && far.indexOf('zebra') < 40, far)
assert.equal(snippet('x'.repeat(60) + 'zebra end', 'zebra'), '…zebra end')

const url = (t: string) => t.match(BARE_URL)?.[0]
assert.equal(url('idea: https://beui.dev/a/toast-stack'), 'https://beui.dev/a/toast-stack')
assert.equal(url('see https://x.y/a?b=1#c, then'), 'https://x.y/a?b=1#c')
assert.equal(url('(https://x.y/a).'), 'https://x.y/a')
assert.equal(url('https://en.wikipedia.org/wiki/Ink_(disambiguation).'), 'https://en.wikipedia.org/wiki/Ink_(disambiguation)')
assert.equal(url('https:// alone'), undefined)

const short = (u: string) => {
  const { lead, cuts } = urlCuts(u)
  let out = '', at = lead
  for (const [a, b] of cuts) { out += u.slice(at, a) + '…'; at = b }
  return out + u.slice(at)
}
assert.equal(short('https://beui.dev/components/motion/shader-background'), 'beui.dev/…/shader-background')
assert.equal(short('https://www.youtube.com/watch?v=dQw4w9WgXcQ'), 'youtube.com/watch?v=dQw4w9WgXcQ')
assert.equal(short('https://x.y'), 'x.y')
assert.equal(short('https://www.'), 'www.')
assert.equal(short('https://x.y/one-folder/another-folder/page/'), 'x.y/…/page/')
assert.equal(short('https://x.y/a/b?next=/' + 'q'.repeat(60)), 'x.y/…/b?next=/' + 'q'.repeat(28) + '…')
assert.equal(url('„https://x.y/a“'), 'https://x.y/a')
assert.equal(url('see https://x.y/a…'), 'https://x.y/a')

// the rail's folders: words by their first letters, and never two alike
assert.deepEqual(initials(['kova', 'kova_companion', 'kova_cloud', 'krume', 'SVB', 'M365 Portal', '']), ['K', 'KC', 'KL', 'KR', 'S', 'MP', '?'])
assert.equal(new Set(initials(['stash', 'SVB', 'Steuer', 'stellar', 'site'])).size, 5)
