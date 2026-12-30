// npm test — the Stash 7 → 8 migration: nothing may go missing on the way over
import assert from 'node:assert/strict'
import { addLines, cutPoint, hits, account, followLinks, linker, mentionIn, migrate, nearestColor, pointList, pointsIn, putPoint, resolveDay, tagsOf, tasksIn, titleOf, withDue } from './notes.ts'

const item = (p: Record<string, unknown>) => ({
  id: 'i', type: 'idea', text: 'x', note: '', pid: null, due: null, at: null, repeat: null,
  flag: false, tags: [], done: false, doneAt: null, ts: 1000, editedAt: null, ...p,
})

// load() empties trash older than TRASH_DAYS, so the deleted item has to be recent
const delAt = Date.now() - 60_000
const v1 = {
  v: 1,
  projects: [{ id: 'p1', name: 'Work', color: '#ff0000', parent: null }, { id: 'p2', name: 'Stash', color: null, parent: 'p1' }],
  items: [
    item({ id: 'a', type: 'idea', text: 'Lisbon trip', note: 'Tram 28 early.', tags: ['travel'] }),
    item({ id: 'b', type: 'task', text: 'send invoice', pid: 'p1', due: '2026-11-30', tags: ['money'] }),
    item({ id: 'c', type: 'task', text: 'book room', pid: 'p1', done: true, doneAt: 2000 }),
    item({ id: 'd', type: 'task', text: 'Rebuild plan', note: 'Steps:\n- data', pid: 'p2', due: '2026-12-04', at: '09:30', flag: true }),
    item({ id: 'e', type: 'task', text: 'buy milk' }),
    item({ id: 'g', type: 'task', text: 'pay rent', due: '2026-12-01', at: '09:00', repeat: 'month', flag: true }),
    item({ id: 'f', type: 'note', text: 'Server setup', note: 'ghcr #server', tags: ['server'] }),
  ],
  trash: [item({ id: 't', type: 'task', text: 'old thing', delAt })],
  subs: [{ id: 's', kind: 'expense', name: 'Fastmail', cost: 5, cycle: 'monthly', due: null }],
  deletes: [],
}

const doc = migrate(v1)
const byId = (id: string) => doc.notes.find((n) => n.id === id)!

// an idea with a page: title, text, its tags as a last line
assert.equal(byId('a').body, '# Lisbon trip\n\nTram 28 early.\n\n#travel\n')
assert.equal(titleOf(byId('a')), 'Lisbon trip')
// a tag already written in the text is not written twice
assert.equal(byId('f').body, '# Server setup\n\nghcr #server\n')
// a task with a page keeps its date as the note's date, and what has no place yet rides along
assert.equal(byId('d').due, '2026-12-04')
assert.equal(byId('d').folder, 'p2')
assert.deepEqual(byId('d').was, { at: '09:30', flag: true })
// page-less tasks become one checklist per folder, dated and tagged; finished ones are left behind
assert.equal(byId('tasks-p1').body, '# Work tasks\n\n- [ ] send invoice @2026-11-30 #money\n')
assert.equal(doc.notes.some((n) => n.body.includes('book room')), false)
assert.equal(byId('tasks-p1').folder, 'p1')
// a page-less task keeps its hour, repeat and flag, written where they can be read
assert.equal(byId('tasks-none').body, '# Tasks\n\n- [ ] buy milk\n- [ ] pay rent @2026-12-01 (09:00, every month, flagged)\n')
// the trash stays the trash
assert.equal(byId('t').deletedAt, delAt)
// folders keep their ids and nesting, subscriptions come over untouched
assert.deepEqual(doc.folders.map((f) => [f.id, f.parent]), [['p1', null], ['p2', 'p1']])
assert.deepEqual(doc.subs, v1.subs)
// migrating twice gives the same document
assert.deepEqual(migrate(v1), doc)

// and the accounting finds every item
const a = account(v1, doc)
assert.deepEqual(a.lost, [])
assert.equal(a.done, 1)
assert.equal(a.notes, 5) // a, d, f, and two checklists
assert.equal(a.trashed, 1)

// tags: words after #, not headings
assert.deepEqual(tagsOf('# Title\n\nsome #Work and #ux-ideas, not a#b or ticket #8673'), ['work', 'ux-ideas'])

// junk still comes out as a whole, empty document
assert.deepEqual(migrate(null), { v: 2, notes: [], folders: [], subs: [], deletes: [] })

// dates as people type them, from Tuesday 1 December 2026
assert.equal(resolveDay('today', '2026-12-01'), '2026-12-01')
assert.equal(resolveDay('tomorrow', '2026-12-01'), '2026-12-02')
assert.equal(resolveDay('fri', '2026-12-01'), '2026-12-04')
assert.equal(resolveDay('tuesday', '2026-12-01'), '2026-12-08') // the next one, not today
assert.equal(resolveDay('2026-12-24', '2026-12-01'), '2026-12-24')
assert.equal(resolveDay('xmas', '2026-12-01'), null)
assert.equal(resolveDay('nextweek', '2026-12-01'), '2026-12-07') // Monday
assert.equal(resolveDay('nextweek', '2026-12-07'), '2026-12-14') // on a Monday, the one after
assert.equal(resolveDay('3d', '2026-12-30'), '2027-01-02')
assert.equal(resolveDay('2w', '2026-12-01'), '2026-12-15')
assert.equal(resolveDay('24.12', '2026-12-01'), '2026-12-24')
assert.equal(resolveDay('5.1.', '2026-12-01'), '2027-01-05') // passed this year: the next one
assert.equal(resolveDay('1.12', '2026-12-01'), '2026-12-01') // today is still this year's
assert.equal(resolveDay('24.12.2027', '2026-12-01'), '2027-12-24')
assert.equal(resolveDay('31.02', '2026-12-01'), null)

// linking: a rename carries its links along, a mention is a whole word outside the title and any link
{
  const note = (id: string, body: string, folder: string | null = null) => ({ id, body, folder, due: null, created: 0, edited: 0 })
  const dir = (id: string, name: string, parent: string | null = null) => ({ id, name, parent, color: null })
  const folders = [dir('p', 'Projects'), dir('k', 'kova', 'p'), dir('w', 'Work')]
  const text = (from: { notes: ReturnType<typeof note>[], folders: typeof folders }, to: typeof from) => followLinks(from, to).notes[0].body
  const doc = (body: string, ...notes: ReturnType<typeof note>[]) => ({ notes: [note('a', body), ...notes], folders })
  const see = '# A\n\nsee [[bike]] and [[Bike]], not [[Biker]]'
  assert.equal(text(doc(see, note('b', '# Bike')), doc(see, note('b', '# Red bike'))), '# A\n\nsee [[Red bike]] and [[Red bike]], not [[Biker]]')

  // a title two notes share: each is named by its path, the bare title still names both
  const two = '# A\n\n[[projects / kova / todo]] [[todo]]'
  const d = doc(two, note('x', '# todo', 'k'), note('y', '# todo', 'w'))
  const l = linker(d)
  assert.equal(l.ref(d.notes[1]), 'Projects / kova / todo')
  assert.equal(l.ref(d.notes[0]), 'A')
  assert.deepEqual(d.notes.map(l.shared), [false, true, true])
  assert.deepEqual(l.to('Projects / Kova / todo').map((n) => n.id), ['x'])
  assert.deepEqual(l.to('todo').map((n) => n.id), ['x', 'y'])
  // moved, its folder renamed, or renamed to a title of its own: the path link follows, the bare one stays
  assert.equal(text(d, doc(two, note('x', '# todo'), note('y', '# todo', 'w'))), '# A\n\n[[todo]] [[todo]]')
  assert.equal(text(d, { ...d, folders: [folders[0], dir('k', 'Kova 2', 'p'), folders[2]] }), '# A\n\n[[Projects / Kova 2 / todo]] [[todo]]')
  assert.equal(text(d, doc(two, note('x', '# plan', 'k'), note('y', '# todo', 'w'))), '# A\n\n[[plan]] [[todo]]')
  // a second note takes a title that was linked: the link stays on the first
  assert.equal(text(doc('# A\n\n[[todo]]', note('x', '# todo', 'k')), doc('# A\n\n[[todo]]', note('y', '# todo', 'w'), note('x', '# todo', 'k'))), '# A\n\n[[Projects / kova / todo]]')
  assert.equal(followLinks(d, d), d)
  // a ] cannot stand in a link: left out of it, and the link still finds the note
  const br = doc('# A\n\n[[Bike]]', note('b', '# Bike [old]'))
  assert.equal(text(doc('# A\n\n[[Bike]]', note('b', '# Bike')), br), '# A\n\n[[Bike old]]')
  assert.equal(linker(br).to('Bike old')[0].id, 'b')
  // a title that reads like another note's path: named by its own path
  const like = linker(doc('# A', note('x', '# Work / todo', 'k'), note('y', '# todo', 'w')))
  assert.equal(like.ref(note('x', '# Work / todo', 'k')), 'Projects / kova / Work / todo')
  // a path to a trashed note follows its folder, but never onto another note
  const bin = { ...note('x', '# todo', 'k'), deletedAt: 1 }
  const t = doc('# A\n\n[[Projects / kova / todo]]', bin)
  assert.equal(text(t, { ...t, folders: [folders[0], dir('k', 'Kova 2', 'p'), folders[2]] }), '# A\n\n[[Projects / Kova 2 / todo]]')
  const u = doc('# A\n\n[[Projects / kova / todo]]', bin, note('y', '# todo', 'w'))
  assert.equal(text(u, { ...u, notes: u.notes.map((n) => (n === bin ? { ...bin, folder: null } : n)) }), u.notes[0].body)
}

// open tasks: checkboxes, and bullets once they have a date; never a ticked one or plain text
assert.deepEqual(tasksIn('# t\n- a\n- b @2026-12-04\n  - [ ] c\n- [x] d @2026-12-04\n- [ ] e @2026-12-05 f\ntext @2026-12-04'),
  [{ line: 2, text: 'b', due: '2026-12-04' }, { line: 3, text: 'c', due: null }, { line: 5, text: 'e  f', due: '2026-12-05' }])
// a pasted `*` list and Windows line ends count, a code block does not
assert.deepEqual(tasksIn('# t\r\n* a @2026-12-04\r\n```\r\n- b @2026-12-04\r\n```\r\n- [ ] c @2026-12-05\r\n'),
  [{ line: 1, text: 'a', due: '2026-12-04' }, { line: 5, text: 'c', due: '2026-12-05' }])

// a task's date, set from the Due page: replaced where it stands, added at the end, or taken away
assert.equal(withDue('- [ ] call @2026-12-01 about it', '2026-12-06'), '- [ ] call @2026-12-06 about it')
assert.equal(withDue('- [ ] call ', '2026-12-06'), '- [ ] call @2026-12-06')
assert.equal(withDue('- [ ] call @2026-12-01 about it', null), '- [ ] call about it')
assert.equal(withDue('- [ ] @2026-12-01 call', null), '- [ ] call')
assert.equal(withDue('- [ ] @2026-12-01', null), '- [ ] ')
const body = '# Bike notes\n\n[[Bike shop]] then bikes, then the bike.'
assert.deepEqual(mentionIn(body, 'Bike'), { at: body.lastIndexOf('bike'), len: 4 })
assert.equal(mentionIn('# Bike\n\nnothing here', 'Bike'), null)
assert.equal(mentionIn('# x\n\nthe car', 'Car'), null)
assert.equal(mentionIn('# x\n\nÜber Fahrrad', 'fahrrad')?.len, 7)

// folder colours: Stash 7's hex snaps to the nearest of the eight, grey to none
assert.equal(nearestColor('#ff0000'), 'red')
assert.equal(nearestColor('#f80'), 'orange')
assert.equal(nearestColor('#3b82f6'), 'blue')
assert.equal(nearestColor('#22c55e'), 'green')
assert.equal(nearestColor('#888888'), null)
assert.equal(nearestColor('teal'), 'teal')
assert.equal(nearestColor('url(x)'), null)
// never in a one-line note's title, a tag, a URL, a link's address or inline code
assert.equal(mentionIn('# Bike repair', 'Bike'), null)
assert.equal(mentionIn('# x\n\n#bike day', 'Bike'), null)
assert.equal(mentionIn('# x\n\nsee https://x.com/bike and [shop](https://x.com/bike-repair)', 'Bike'), null)
assert.equal(mentionIn('# x\n\nrun `bike --fast`', 'Bike'), null)
assert.equal(mentionIn('# x\n\nsteps in TODO.md)', 'todo'), null)
assert.equal(mentionIn('# x\n\nsee the todo.', 'todo')?.len, 4)
assert.equal(mentionIn('# x\n\n#bike and the bike', 'Bike')?.at, '# x\n\n#bike and the bike'.lastIndexOf('bike'))
assert.equal(nearestColor('none'), null)

// a line added lands in the note's own list, not under its last heading
assert.equal(addLines('# todo\n\n- a\n- b\n\n---\n\n## Plan\n- [ ] x\n', 'c'), '# todo\n\n- a\n- b\n- c\n\n---\n\n## Plan\n- [ ] x\n')
assert.equal(addLines('# ideas\n\n- a', '- one\n\n* two'), '# ideas\n\n- a\n- one\n- two\n')
assert.equal(addLines('# ideas\n\n', 'a'), '# ideas\n\n- a\n\n')
assert.equal(addLines('# list\n- [x] a\n\n#tag\n', 'b'), '# list\n- [x] a\n- [ ] b\n\n#tag\n')
assert.equal(addLines('# t\n## Plan\n- x\n', 'a'), '# t\n\n- a\n\n## Plan\n- x\n')
assert.equal(addLines('# t\n\nsome text\n', '- [ ] a'), '# t\n\nsome text\n\n- [ ] a\n')
assert.equal(addLines('# t\n', ' \n'), '# t\n')
assert.equal(addLines('# t\n\n- a\n\n```\nnpm ci\n# install\n```\n', 'b'), '# t\n\n- a\n\n```\nnpm ci\n# install\n```\n\n- b\n')
// a search is words in any order, the folder's included
assert.equal(hits('kova ideas', '# ideas\n\n- a', 'Projects / kova'), 2)
assert.equal(hits('pointer kova', '# ideas\n\n- Mouse Pointer', 'Projects / kova'), 1)
assert.equal(hits('kova stripe', '# ideas\n\n- a', 'Projects / kova'), 0)

// the points left in a list
assert.equal(pointsIn('# todo\n\n- one\n  - under it\n* two\n- [ ] three\n- [x] done\n1. four\n- [[link]]\n'), 5)
assert.equal(pointsIn('# todo\r\n\r\n- \r\n- [ ] \r\n- [x] done\r\ntext\r\n---\r\n'), 0)
assert.equal(pointsIn('# todo\n```\n- in code\n```\n'), 0)
// a point goes with what is under it, and lands between the others or starts the list
const list = '# todo\n\n- one\n  - under it\n- [ ] two\n- [x] done\n\n#tag\n'
assert.deepEqual(pointList(list).map((p) => [p.line, p.end, p.text, p.box]), [[2, 4, 'one', false], [4, 5, 'two', true]])
assert.deepEqual(cutPoint(list, 0), { text: '- one\n  - under it', body: '# todo\n\n- [ ] two\n- [x] done\n\n#tag\n' })
assert.deepEqual(cutPoint(list, 9), { text: '', body: list })
assert.equal(putPoint(list, '- new', 1), '# todo\n\n- one\n  - under it\n- new\n- [ ] two\n- [x] done\n\n#tag\n')
assert.equal(putPoint(list, '- new', 2), '# todo\n\n- one\n  - under it\n- [ ] two\n- new\n- [x] done\n\n#tag\n')
assert.equal(putPoint('# ideas\n\n', '- new', 0).trimEnd(), '# ideas\n\n- new')
// a code block or text after a blank line, under a point, goes with it
const code = '# todo\n\n- a\n  ```\n  x\n\n  y\n  ```\n\n  more\n- b\n'
assert.deepEqual(cutPoint(code, 0), { text: '- a\n  ```\n  x\n\n  y\n  ```\n\n  more', body: '# todo\n\n- b\n' })
// and is put into an empty list just as it was
assert.equal(putPoint('# ideas\n', cutPoint(code, 0).text, 0), '# ideas\n\n- a\n  ```\n  x\n\n  y\n  ```\n\n  more\n')
// the end of a section is its end, not the start of the next; the title is no point
assert.equal(putPoint('# t\n\n- a\n\n## Later\n\n- b\n', '- n', 1), '# t\n\n- a\n- n\n\n## Later\n\n- b\n')
assert.equal(putPoint('1. Plan\n\n- a\n', '- b', 0), '1. Plan\n\n- b\n- a\n')
