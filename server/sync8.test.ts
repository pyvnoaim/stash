// npm test — Stash 8 sync: per-record pushes, pulls since a seq, and the line merge
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { merge3, sync8 } from './sync8.ts'

// the merge: different lines both land, the same line goes to the newer write
assert.deepEqual(merge3('a\nb\nc', 'A\nb\nc', 'a\nb\nC'), { text: 'A\nb\nC', clash: false })
assert.deepEqual(merge3('a\nb\nc', 'a\nX\nc', 'a\nY\nc'), { text: 'a\nY\nc', clash: true })
assert.deepEqual(merge3('a\nb', 'a\nb\nmine', 'a\nb'), { text: 'a\nb\nmine', clash: false })
assert.deepEqual(merge3('a\nb', 'top\na\nb', 'a\nb\nend'), { text: 'top\na\nb\nend', clash: false })
assert.deepEqual(merge3('a\nb\nc', 'a\nc', 'a\nb\nc\nd'), { text: 'a\nc\nd', clash: false })
assert.equal(merge3('x', 'same', 'same').clash, false)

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
