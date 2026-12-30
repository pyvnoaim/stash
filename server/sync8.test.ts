// npm test — Stash 8 sync: per-record pushes, pulls since a seq, and the line merge
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { unimport } from '../src/lib/merge.ts'
import { merge3, sync8 } from './sync8.ts'

// the merge: different lines both land, the same line goes to the newer write
assert.deepEqual(merge3('a\nb\nc', 'A\nb\nc', 'a\nb\nC'), { text: 'A\nb\nC', clash: false })
assert.deepEqual(merge3('a\nb\nc', 'a\nX\nc', 'a\nY\nc'), { text: 'a\nY\nc', clash: true })
assert.deepEqual(merge3('a\nb', 'a\nb\nmine', 'a\nb'), { text: 'a\nb\nmine', clash: false })
assert.deepEqual(merge3('a\nb', 'top\na\nb', 'a\nb\nend'), { text: 'top\na\nb\nend', clash: false })
assert.deepEqual(merge3('a\nb\nc', 'a\nc', 'a\nb\nc\nd'), { text: 'a\nc\nd', clash: false })
assert.equal(merge3('x', 'same', 'same').clash, false)
// both added to one list: every line stays; one that was only typed on is not doubled
assert.deepEqual(merge3('- a\n', '- a\n- claude\n', '- a\n- mine\n'), { text: '- a\n- claude\n- mine\n', clash: false })
assert.deepEqual(merge3('- a\n- b\n', '- a\n- new\n- b\n', '- a\n- b!\n'), { text: '- a\n- new\n- b!\n', clash: false })
assert.deepEqual(merge3('- a\n', '- a\n- buy\n', '- a\n- buy milk\n'), { text: '- a\n- buy milk\n', clash: true })
assert.deepEqual(merge3('- a\n', '- a\n- b\n', '- a\n- b\n- c\n'), { text: '- a\n- b\n- c\n', clash: false })

// a block's sub-points stay under it, and a line both have stands once though the next one was edited too
assert.deepEqual(merge3('- z', '- z\n- shop\n  - milk', '- z\n- shop\n  - eggs'), { text: '- z\n- shop\n  - milk\n  - eggs', clash: false })
assert.deepEqual(merge3('- a\n- b', '- a\n- new\n- b', '- a\n- new\n- b!'), { text: '- a\n- new\n- b!', clash: false })
assert.deepEqual(merge3('- a\n- b', '- a\n- new\n- b!', '- a\n- new\n- b'), { text: '- a\n- new\n- b!', clash: false })

// taking an import back: what it changed, dropped or added, but not what came from elsewhere since
{
  const D = (...notes: [string, string][]) => ({ notes: notes.map(([id, body]) => ({ id, body })), folders: [], subs: [] })
  const was = D(['a', 'old'], ['b', 'gone'], ['c', 'old']), imported = D(['a', 'backup'], ['c', 'backup'], ['x', 'backup only'])
  assert.deepEqual(unimport(was, imported, D(['a', 'backup'], ['c', 'typed since'], ['x', 'backup only'], ['n', 'from Claude'])),
    D(['a', 'old'], ['b', 'gone'], ['c', 'typed since'], ['n', 'from Claude']))
}

// the store, on an in-memory database with the one table it leans on
const db = new DatabaseSync(':memory:')
db.exec(`create table users (id integer primary key, name text);
  create table docs (v integer primary key autoincrement, user integer, ts integer, device text, json text);
  insert into users (id, name) values (1, 'me'), (2, 'other');`)
// a Stash 7 document comes over on the first look
db.prepare('insert into docs (user, ts, json) values (?, ?, ?)').run(1, 1, JSON.stringify({
  v: 1, projects: [{ id: 'p', name: 'Work', color: null, parent: null }],
  items: [{ id: 'n1', type: 'idea', text: 'Hello', note: 'one\ntwo\nthree', pid: 'p', due: null, at: null, repeat: null, flag: false, tags: [], done: false, doneAt: null, ts: 1, editedAt: null }],
  trash: [], subs: [], deletes: [],
}))
const s = sync8(db)
const first = s.pull(1, 0)
assert.deepEqual(first.records.map((r) => r.kind + ':' + r.id).sort(), ['folder:p', 'note:n1'])
const n1 = first.records.find((r) => r.id === 'n1')!
assert.equal((n1.data as { body: string }).body, '# Hello\n\none\ntwo\nthree\n')
// another account sees nothing of it
assert.deepEqual(s.pull(2, 0).records, [])

// device A writes from what it saw; device B, from the same base, writes a different line
const body = (n1.data as { body: string }).body
s.push(1, [{ kind: 'note', id: 'n1', base: n1.seq, data: { ...n1.data, body: body.replace('one', 'ONE') } }])
const b = s.push(1, [{ kind: 'note', id: 'n1', base: n1.seq, data: { ...n1.data, body: body.replace('three', 'THREE') } }])
assert.equal((b.records[0].data as { body: string }).body, '# Hello\n\nONE\ntwo\nTHREE\n')
assert.deepEqual(b.clashes, [])
// pulling since the first look returns only what moved, once
const since = s.pull(1, first.seq)
assert.deepEqual(since.records.map((r) => r.id), ['n1'])
assert.equal(s.pull(1, since.seq).records.length, 0)

// a new note, a delete, and junk refused before anything is written
s.push(1, [{ kind: 'note', id: 'n2', base: null, data: { id: 'n2', body: '# New\n' } }])
const del = s.push(1, [{ kind: 'folder', id: 'p', base: null, data: null }])
assert.equal(del.records[0].data, null)
// a bad record is refused on its own; the good one beside it is stored
const mixed = s.push(1, [{ kind: 'nope', id: 'x', base: null, data: {} }, { kind: 'note', id: 'ok', base: null, data: { id: 'ok', body: '# Fine\n' } }, { kind: 'note', id: 'y', base: null, data: { title: 'no body' } }])
assert.deepEqual(mixed.rejected.map((r) => r.error), ['bad kind', 'note without body'])
assert.deepEqual(mixed.records.map((r) => r.id), ['ok'])

// a stale write keeps what another device changed in other fields: a move and a trash survive a body edit
const base = s.pull(1, 0).records.find((r) => r.id === 'ok')!
s.push(1, [{ kind: 'note', id: 'ok', base: base.seq, data: { ...base.data, folder: 'p', deletedAt: 99 } }])
const stale = s.push(1, [{ kind: 'note', id: 'ok', base: base.seq, data: { ...base.data, body: '# Fine\n\nmore\n' } }])
assert.deepEqual({ folder: stale.records[0].data!.folder, deletedAt: stale.records[0].data!.deletedAt, body: stale.records[0].data!.body }, { folder: 'p', deletedAt: 99, body: '# Fine\n\nmore\n' })
// a device that was away for hundreds of saves still merges; one whose base is gone keeps the lines of both
let clock = 0
for (const saves of [40, 260]) {
  const id = 'long' + saves, N = (b: string) => ({ id, body: b, edited: ++clock })
  const put = (base: number | null, b: string) => s.push(1, [{ kind: 'note', id, base, data: N(b) }])
  const away = put(null, '# todo\n\nold\nend').records[0].seq
  let at = away
  for (let i = 1; i <= saves; i++) at = put(at, `# todo\n\nold\nmac ${i}\nend`).records[0].seq
  const late = put(away, '# todo\n\nphone\nold\nend')
  assert.equal(late.records[0].data!.body, `# todo\n\nphone\nold\nmac ${saves}\nend`)
  assert.equal(late.clashes.length, saves > 200 ? 1 : 0)
}
// History: one version per ten minutes of work, the newest of them, and its text
{
  const h = s.history(1, 'long40')
  assert.ok(h.length === 1 || h.length === 2)
  assert.match(s.version(1, 'long40', h[0].seq)!, /phone/)
  assert.equal(s.version(2, 'long40', h[0].seq), null, 'another account sees none of it')
  // what a clash or a big deletion took is listed, though newer versions share its ten minutes
  const put = (base: number | null, body: string) => s.push(1, [{ kind: 'note', id: 'c', base, data: { id: 'c', body, edited: ++clock } }])
  const a = put(null, '# c\n\nx').records[0].seq, mac = put(a, '# c\n\nmac').records[0].seq, won = put(a, '# c\n\nphone')
  assert.deepEqual(won.clashes, ['c'])
  const long = put(won.records[0].seq, '# c\n\n' + 'words '.repeat(30)).records[0].seq
  put(long, '# c\n')
  const seqs = s.history(1, 'c').map((v) => v.seq)
  assert.ok(seqs.includes(mac) && seqs.includes(long), 'the lost text can be found: ' + seqs)
  // a first write whose answer never came back is typed on, not doubled
  s.push(1, [{ kind: 'note', id: 'd', base: null, data: { id: 'd', body: '# d\n\ncall the bank' } }])
  const again = s.push(1, [{ kind: 'note', id: 'd', base: null, data: { id: 'd', body: '# d\n\ncall the bank tomorrow' } }])
  assert.deepEqual([again.records[0].data!.body, again.clashes], ['# d\n\ncall the bank tomorrow', []])
  // a save resent because its answer was lost does not undo what came after it
  {
    const mac = { kind: 'note', id: 're', base: null as number | null, data: { id: 're', body: '- call', edited: 1 } }
    const base = s.push(1, [mac]).records[0].seq
    const sent = { ...mac, base, data: { id: 're', body: '- call bank', edited: 2 } }
    const got = s.push(1, [sent]).records[0].seq
    s.push(1, [{ ...mac, base: got, data: { id: 're', body: '- call bank tuesday', edited: 3 } }])
    const again = s.push(1, [sent])
    assert.deepEqual([again.records[0].data!.body, again.clashes], ['- call bank tuesday', []])
  }
  // older ones thin out to hours, then days, then go
  const add = db.prepare("insert into revs (user, kind, id, seq, ts, json) values (1, 'note', 'old', ?, ?, '{\"body\":\"x\"}')")
  const day = 864e5, noon = Math.floor(Date.now() / day) * day - 20 * day
  add.run(-9, noon - 100 * day); add.run(-8, noon); add.run(-7, noon + 60_000); add.run(-6, noon + day)
  let b: number | null = null
  for (let i = 0; i < 201; i++) b = s.push(1, [{ kind: 'note', id: 'old', base: b, data: { id: 'old', body: 'v' + i } }]).records[0].seq
  assert.deepEqual((db.prepare("select seq from revs where id = 'old' and seq < 0 order by seq").all() as { seq: number }[]).map((r) => r.seq), [-7, -6])
}
// and the account is live on Stash 8 from its first record
assert.equal(s.live(1), true)
assert.equal(s.live(2), false)

// sealed backups: round-trip, and a wrong key or a flipped byte is refused rather than restored
{
  const { seal, unseal, backupKey } = await import('./index.ts')
  const key = backupKey('a'.repeat(64))!
  const plain = Buffer.from('SQLite format 3\0 pretend database')
  const sealed = seal(plain, key)
  assert.deepEqual(unseal(sealed, key), plain)
  assert.throws(() => unseal(sealed, backupKey('b'.repeat(64))!))
  const bad = Buffer.from(sealed); bad[bad.length - 1] ^= 1
  assert.throws(() => unseal(bad, key))
  assert.throws(() => backupKey('short'))
  assert.equal(backupKey(''), null)
}

// a folder's canvas: cards moved on two devices from the same base both keep their new place; tidied up by the newer write, they all go
{
  const put = (base: number | null, board: unknown) => s.push(1, [{ kind: 'folder', id: 'cv', base, data: { id: 'cv', name: 'kova', parent: null, color: null, board } }]).records[0]
  const start = put(null, { a: [0, 0, 300], b: [324, 0, 300] })
  put(start.seq, { a: [0, 0, 300], b: [648, 0, 300] })
  const both = put(start.seq, { a: [0, 96, 300], b: [324, 0, 300] })
  assert.deepEqual(both.data!.board, { a: [0, 96, 300], b: [648, 0, 300] })
  assert.equal(put(both.seq, null).data!.board, null)
}
