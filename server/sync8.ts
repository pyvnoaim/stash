/**
 * Stash 8's sync: every note, folder and subscription is its own record, and a device sends only
 * the records it changed. The server stamps each write with the account's next sequence number,
 * so "what changed since I last looked" is one indexed query: `seq > since`.
 *
 * A write names the sequence number it was based on. If the record has moved on since (another
 * device wrote it in between), a note's text is merged line by line against that base, so edits
 * in different places both survive; where both touched the same lines the newer write wins. Either
 * way the version it replaced is kept in `revs` (see `pruneRevs`), and a note's History brings it back.
 *
 * Everything here is synchronous node:sqlite with no await between a read and its write, so two
 * pushes can never interleave inside one record.
 */
import type { DatabaseSync } from 'node:sqlite'
import { migrate } from '../src/lib/notes.ts'
import { mergeFields } from '../src/lib/merge.ts'

export const SCHEMA8 = `
  create table if not exists recs (
    user integer not null references users(id) on delete cascade,
    kind text not null, id text not null, seq integer not null, json text,
    primary key (user, kind, id)
  );
  create index if not exists recs_seq on recs (user, seq);
  create table if not exists revs (
    user integer not null references users(id) on delete cascade,
    kind text not null, id text not null, seq integer not null, ts integer not null, json text
  );
  create index if not exists revs_key on revs (user, kind, id, seq desc);
`

export const KINDS = ['note', 'folder', 'sub'] as const
export type Kind = (typeof KINDS)[number]
export interface Rec { kind: Kind, id: string, seq: number, data: Record<string, unknown> | null }
export interface Push { kind: Kind, id: string, base: number | null, data: Record<string, unknown> | null }

/* Every pause in typing is a version, so a small number of them is minutes: a device that was away for
   longer has no base left to merge from. */
const REVS_KEPT = 200
const MAX_REC = 1_000_000

export { merge3 } from '../src/lib/merge.ts'

/* ---------- the store ---------- */

export function sync8(db: DatabaseSync) {
  db.exec(SCHEMA8)
  // a version another device's write won over: History always lists it
  try { db.exec('alter table revs add column lost integer') } catch { /* already there */ }
  const q = {
    seq: db.prepare('select coalesce(max(seq), 0) as s from recs where user = ?'),
    get: db.prepare('select seq, json from recs where user = ? and kind = ? and id = ?'),
    put: db.prepare('insert into recs (user, kind, id, seq, json) values (?, ?, ?, ?, ?) on conflict (user, kind, id) do update set seq = excluded.seq, json = excluded.json'),
    since: db.prepare('select kind, id, seq, json from recs where user = ? and seq > ? order by seq'),
    any: db.prepare('select 1 from recs where user = ? limit 1'),
    rev: db.prepare('select json from revs where user = ? and kind = ? and id = ? and seq = ?'),
    had: db.prepare('select 1 from revs where user = ? and kind = ? and id = ? and seq > ? and json is ? limit 1'),
    addRev: db.prepare('insert into revs (user, kind, id, seq, ts, json) values (?, ?, ?, ?, ?, ?)'),
    // the newest ones, then the last of each hour for a week and of each day for ninety
    pruneRevs: db.prepare(`delete from revs where user = :u and kind = :k and id = :i
      and seq not in (select seq from revs where user = :u and kind = :k and id = :i order by seq desc limit ${REVS_KEPT})
      and (ts < :now - 90 * 86400000 or seq not in (select max(seq) from revs where user = :u and kind = :k and id = :i
        group by case when ts > :now - 7 * 86400000 then ts / 3600000 else -(ts / 86400000) end))`),
    // newest first: the last version of every ten minutes of work, and any that lost a clash or a good piece of its text next
    history: db.prepare(`select seq, ts from (select seq, ts, json, lost, length(json) - lead(length(json)) over (order by seq) as cut,
        row_number() over (partition by ts / 600000 order by seq desc) as nth from revs where user = ? and kind = 'note' and id = ?)
      where json is not null and (nth = 1 or lost or cut > 80) order by seq desc`),
    lost: db.prepare('update revs set lost = 1 where user = ? and kind = ? and id = ? and seq = ?'),
    // the version a record began as, while none has been pruned
    first: db.prepare(`select json from revs where user = :u and kind = :k and id = :i
      and (select count(*) from revs where user = :u and kind = :k and id = :i) < ${REVS_KEPT} order by seq limit 1`),
    latestDoc: db.prepare('select json from docs where user = ? order by v desc limit 1'),
  }
  const next = (user: number) => (q.seq.get(user) as { s: number }).s + 1
  const row = (r: { kind: string, id: string, seq: number, json: string | null }): Rec =>
    ({ kind: r.kind as Kind, id: r.id, seq: r.seq, data: r.json ? JSON.parse(r.json) : null })

  /** First look from an account with no records: bring its Stash 7 document over once. */
  function bootstrap(user: number) {
    if (q.any.get(user)) return
    const v1 = q.latestDoc.get(user) as { json: string } | undefined
    if (!v1) return
    const doc = migrate(JSON.parse(v1.json))
    let seq = next(user)
    db.exec('begin')
    try {
      const put = (kind: Kind, id: string, data: unknown) => {
        const json = JSON.stringify(data)
        q.put.run(user, kind, id, seq, json)
        q.addRev.run(user, kind, id, seq, Date.now(), json)
        seq++
      }
      for (const n of doc.notes) put('note', n.id, n)
      for (const f of doc.folders) put('folder', f.id, f)
      for (const s of doc.subs) put('sub', s.id, s)
      db.exec('commit')
    } catch (e) { db.exec('rollback'); throw e }
  }

  function pull(user: number, since: number): { seq: number, records: Rec[] } {
    bootstrap(user)
    const records = (q.since.all(user, since) as { kind: string, id: string, seq: number, json: string | null }[]).map(row)
    return { seq: (q.seq.get(user) as { s: number }).s, records }
  }

  /** Validate a push: the shape a record must have before anything is written. */
  function check(p: unknown): Push | string {
    const x = p as Partial<Push>
    if (!x || !KINDS.includes(x.kind as Kind)) return 'bad kind'
    if (typeof x.id !== 'string' || !x.id || x.id.length > 64) return 'bad id'
    if (x.base !== null && !Number.isInteger(x.base)) return 'bad base'
    if (x.data !== null && (typeof x.data !== 'object' || Array.isArray(x.data))) return 'bad data'
    if (x.data && JSON.stringify(x.data).length > MAX_REC) return 'too large'
    if (x.kind === 'note' && x.data && typeof x.data.body !== 'string') return 'note without body'
    return x as Push
  }

  /**
   * Store what a device changed. A record that fails its check is refused on its own (listed in
   * `rejected`) and the rest are stored, so one bad note never stalls a device's whole sync.
   * A record changed elsewhere since the device's base is merged field by field against that base
   * (the body line by line): a move, a date or a trash made on another device survives a stale write.
   */
  function push(user: number, items: unknown[]): { seq: number, records: Rec[], clashes: string[], rejected: { kind: unknown, id: unknown, error: string }[] } {
    const pushes: Push[] = []
    const rejected: { kind: unknown, id: unknown, error: string }[] = []
    for (const it of items) {
      const c = check(it)
      if (typeof c === 'string') rejected.push({ kind: (it as Push)?.kind, id: (it as Push)?.id, error: c }); else pushes.push(c)
    }
    bootstrap(user)
    const written: Rec[] = []
    const clashes: string[] = []
    db.exec('begin')
    try {
      for (const p of pushes) {
        const cur = q.get.get(user, p.kind, p.id) as { seq: number, json: string | null } | undefined
        let data = p.data
        // sent before, and stored, but the answer never got back (a window closed on it): not a new write over what came after
        if (cur && cur.seq !== p.base && q.had.get(user, p.kind, p.id, p.base ?? -1, data ? JSON.stringify(data) : null)) {
          written.push(row({ kind: p.kind, id: p.id, ...cur }))
          continue
        }
        if (cur && cur.seq !== p.base) {
          // written elsewhere since this device last saw it: merge against what both started from
          // no base from a device whose first write arrived but whose answer was lost: it began from that first write
          const baseJson = p.base === null ? (q.first.get({ u: user, k: p.kind, i: p.id }) as { json: string | null } | undefined)?.json ?? null : (q.rev.get(user, p.kind, p.id, p.base) as { json: string | null } | undefined)?.json ?? null
          if (data && cur.json) {
            const mine = JSON.parse(cur.json) as Record<string, unknown>
            const m = mergeFields(baseJson ? JSON.parse(baseJson) : null, mine, data)
            if (m.clash) { clashes.push(p.id); q.lost.run(user, p.kind, p.id, cur.seq) }
            data = p.kind === 'note' ? { ...m.data, edited: Math.max(Number(data.edited ?? 0), Number(mine.edited ?? 0)) } : m.data
          } else if (cur.json !== baseJson) { clashes.push(p.id); q.lost.run(user, p.kind, p.id, cur.seq) } // a delete racing an edit, or an edit racing a delete: the newer write stands
        }
        const json = data ? JSON.stringify(data) : null
        if (cur && cur.json === json) { written.push(row({ kind: p.kind, id: p.id, seq: cur.seq, json })); continue }
        const seq = next(user)
        q.put.run(user, p.kind, p.id, seq, json)
        // every version is kept as the revision for its seq, so the next writer has a base to merge from
        q.addRev.run(user, p.kind, p.id, seq, Date.now(), json)
        q.pruneRevs.run({ u: user, k: p.kind, i: p.id, now: Date.now() })
        written.push({ kind: p.kind, id: p.id, seq, data })
      }
      db.exec('commit')
    } catch (e) { db.exec('rollback'); throw e }
    return { seq: (q.seq.get(user) as { s: number }).s, records: written, clashes, rejected }
  }

  /** Whether this account has moved to Stash 8 (its old document is read-only from then on). */
  const live = (user: number) => !!q.any.get(user)

  const history = (user: number, id: string) => q.history.all(user, id) as { seq: number, ts: number }[]
  const version = (user: number, id: string, seq: number): string | null => {
    const r = q.rev.get(user, 'note', id, seq) as { json: string | null } | undefined
    return r?.json ? (JSON.parse(r.json) as { body: string }).body : null
  }

  return { pull, push, live, history, version }
}
