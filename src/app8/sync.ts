/**
 * Keeping this device and the server in step, local-first: the app reads and writes its own copy
 * (store.ts) and never waits on the network. Every note, folder and subscription that changes here
 * is marked, and half a second after the typing stops the marked ones go up, each with the server
 * seq it was based on. Changes from elsewhere come down when the server says so (`sync` on the live
 * stream), when the window comes back, and once a minute regardless.
 *
 * Rules that keep edits from being lost:
 * - Only a pull moves `meta.seq`; a push never does (it would skip other devices' writes).
 * - A record typed into since it was sent is never overwritten from the server; when the server
 *   merged it with someone else's edit, that merge is folded into the local copy line by line.
 * - The document is on disk before the bookmark that assumes it is (`flushDoc` before `saveMeta`).
 */
import { mergeFields } from '../lib/merge.ts'
import { flushDoc, getState, patchState, sweepTrash, titleOf, toast, watchDoc, type Doc } from './store.ts'

type Kind = 'note' | 'folder' | 'sub'
interface Rec { kind: Kind, id: string, seq: number, data: Record<string, unknown> | null }
interface Meta { seq: number, pulled: boolean, base: Record<string, number>, dirty: string[], device: string }

const META_KEY = 'stash8-sync'
const LIST = { note: 'notes', folder: 'folders', sub: 'subs' } as const
const key = (k: Kind, id: string) => k + ':' + id
// what one POST carries at most; the server takes 8 MB, and a few notes with pictures add up
const BATCH_BYTES = 4_000_000

let meta: Meta = (() => {
  try {
    // a bookmark without its document (signed out, or cleared) would take every note for deleted here
    if (!localStorage.getItem('stash8')) throw new Error('fresh')
    const m = JSON.parse(localStorage.getItem(META_KEY) ?? '')
    if (m && typeof m.seq === 'number') return { pulled: m.seq > 0, ...m }
  } catch { /* fresh */ }
  return { seq: 0, pulled: false, base: {}, dirty: [], device: crypto.randomUUID() }
})()
const dirty = new Set(meta.dirty)
const writeMeta = () => {
  meta.dirty = [...dirty]
  try { localStorage.setItem(META_KEY, JSON.stringify(meta)) } catch { /* private window */ }
}
/** After a pull or a push moved the bookmark: the document first, so the bookmark never claims
 *  records the stored document does not hold. */
const saveMeta = () => { if (flushDoc()) writeMeta() }
/* While typing only the dirty marks change, and they need no flush: a mark on a record whose newer
   text has not reached disk yet just sends what is on disk. Written once the keys go quiet, so a
   keystroke never serialises the whole document. */
let markTimer = 0
const saveMarks = () => { clearTimeout(markTimer); markTimer = window.setTimeout(saveMeta, 300) }
let applying = false
// this tab, not this browser: two tabs share `meta.device`, and each has to hear of the other's writes
const tab = crypto.randomUUID()

/** What each record looks like locally, by key. */
function records(d: Doc, other?: Doc) {
  const m = new Map<string, { kind: Kind, id: string, data: Record<string, unknown> }>()
  for (const k of Object.keys(LIST) as Kind[]) {
    // a list the change did not touch is the same array on both sides: nothing in it can differ
    if (other && d[LIST[k]] === other[LIST[k]]) continue
    for (const x of d[LIST[k]] as unknown as { id: string }[]) m.set(key(k, x.id), { kind: k, id: x.id, data: x as unknown as Record<string, unknown> })
  }
  return m
}

// every local change marks the records it touched; a change that came from the server does not
watchDoc((prev, next) => {
  if (applying) return
  const a = records(prev, next), b = records(next, prev)
  for (const [k, r] of b) if (a.get(k)?.data !== r.data) dirty.add(k)
  for (const k of a.keys()) if (!b.has(k)) dirty.add(k)
  saveMarks()
  schedule()
})

/** Put records into the local document. `replace` decides, per record, what lands. */
function apply(recs: Rec[], pick: (r: Rec, local: Record<string, unknown> | undefined) => Record<string, unknown> | null | 'keep') {
  if (!recs.length) return
  const d = getState().doc
  const lists = { notes: [...d.notes], folders: [...d.folders], subs: [...d.subs] } as unknown as Record<string, Record<string, unknown>[]>
  for (const r of recs) {
    const list = lists[LIST[r.kind]]
    const i = list.findIndex((x) => x.id === r.id)
    const v = pick(r, i >= 0 ? list[i] : undefined)
    if (v === 'keep') continue
    if (v === null) { if (i >= 0) list.splice(i, 1) }
    else if (i >= 0) list[i] = v
    else list.push(v)
  }
  applying = true
  try { patchState({ doc: { ...d, ...lists } as unknown as Doc }) } finally { applying = false }
}

async function call(path: string, init?: RequestInit) {
  // `keepalive` lets a small save finish after the window is gone; browsers refuse it past 64 KB
  const r = await fetch(path, { ...init, keepalive: typeof init?.body === 'string' && new Blob([init.body]).size < 60_000, credentials: 'same-origin', headers: { 'content-type': 'application/json' } })
  if (r.status === 401) { patchState({ auth: false }); throw new Error('signed out') }
  if (!r.ok) throw new Error(String(r.status))
  patchState({ auth: true })
  // a live stream refused while signed out is closed for good: open it again now that we are in
  if (!stream || stream.readyState === EventSource.CLOSED) listen()
  return r.json()
}

let pulling: Promise<void> | null = null
export const pull = () => (pulling ??= doPull().finally(() => { pulling = null }))

async function doPull() {
  try {
    const first = !meta.pulled
    // the newest write this device knows the server took, before asking: an honest answer is never older
    const known = Math.max(meta.seq, ...Object.values(meta.base))
    const { seq, records: recs } = await call('/api/sync?since=' + meta.seq) as { seq: number, records: Rec[] }
    /* The server is behind this device: its database was put back from a backup. What this device has
       from after that backup goes up again, and it looks for changes from there on. */
    if (seq < known) {
      for (const [k, b] of Object.entries(meta.base)) if (b > seq) { delete meta.base[k]; dirty.add(k) }
      meta.seq = 0
      saveMeta()
      return await doPull()
    }
    if (first && recs.length) {
      /* This device's first look at an account that already has notes: the server's copy is the
         truth, and whatever was here (an import, a test) gives way, except anything typed here that
         has not gone up yet, which is kept and pushed. */
      const local = records(getState().doc)
      applying = true
      try {
        const keep = { v: 2 as const, notes: [], folders: [], subs: [], deletes: [] } as unknown as Record<string, unknown[]>
        for (const k of dirty) { const r = local.get(k); if (r) keep[LIST[r.kind]].push(r.data) }
        patchState({ doc: keep as unknown as Doc })
      } finally { applying = false }
    }
    apply(recs, (r, local) => {
      const k = key(r.kind, r.id)
      // typed into since: skip it and keep the old base, so the push that follows is merged, not a blind overwrite
      if (dirty.has(k) && local) return 'keep'
      // deleted here and not sent yet: it stays deleted, unless it is a note someone still uses elsewhere
      if (dirty.has(k)) { if (r.kind !== 'note' || !r.data || r.data.deletedAt) return 'keep'; dirty.delete(k) }
      // read before a push of ours that has been answered since: older than what is here
      if (meta.base[k] > r.seq) return 'keep'
      meta.base[k] = r.seq
      return r.data
    })
    meta.seq = Math.max(meta.seq, seq)
    meta.pulled = true
    // the server had nothing yet and this device has notes: they are the first to go up
    if (first && !recs.length) for (const k of records(getState().doc).keys()) dirty.add(k)
    saveMeta()
    patchState({ sync: 'idle' })
    // after a pull, so a note deleted elsewhere is swept once, here or there
    sweepTrash()
    if (dirty.size) schedule(0)
  } catch (e) { if ((e as Error).message !== 'signed out') patchState({ sync: 'offline' }) }
}

let timer = 0
let pushing = false
function schedule(ms = 500) { clearTimeout(timer); timer = window.setTimeout(push, ms) }
// records the server would not take, by the exact copy it refused: not resent until that copy changes
const refused = new Map<string, unknown>()
const isRefused = (k: string, local: ReturnType<typeof records>) => refused.has(k) && refused.get(k) === (local.get(k)?.data ?? null)

async function push() {
  if (pushing || getState().auth === false || !meta.pulled) return
  const local = records(getState().doc)
  // a batch that fits in one request; the rest go in the next round
  const sent: { k: string, ref: Record<string, unknown> | undefined, rec: { kind: Kind, id: string, base: number | null, data: Record<string, unknown> | null } }[] = []
  let bytes = 0
  for (const k of dirty) {
    if (isRefused(k, local)) continue
    const kind = k.slice(0, k.indexOf(':')) as Kind, id = k.slice(k.indexOf(':') + 1)
    const data = local.get(k)?.data ?? null
    const size = JSON.stringify(data).length
    if (sent.length && bytes + size > BATCH_BYTES) break
    bytes += size
    sent.push({ k, ref: local.get(k)?.data, rec: { kind, id, base: meta.base[k] ?? null, data } })
    if (sent.length >= 500) break
  }
  if (!sent.length) return
  pushing = true
  patchState({ sync: 'saving' })
  try {
    const out = await call('/api/sync', { method: 'POST', body: JSON.stringify({ device: tab, records: sent.map((s) => s.rec) }) }) as
      { records: Rec[], clashes?: string[], rejected?: { kind: Kind, id: string, error: string }[] }
    const byKeyRef = new Map(sent.map((s) => [s.k, s.ref ?? null]))
    for (const x of out.rejected ?? []) {
      const k = key(x.kind, x.id)
      const was = byKeyRef.get(k) ?? null
      refused.set(k, was)
      const title = String((was as { body?: string } | null)?.body ?? '').split('\n', 1)[0].replace(/^#\s*/, '')
      toast(`Not synced: “${title || x.id}” (${x.error}). It stays on this device.`)
    }
    for (const id of out.clashes ?? []) {
      const n = getState().doc.notes.find((x) => x.id === id)
      if (n) toast(`“${titleOf(n) || 'Untitled'}” was changed on two devices at once. Check it: older versions are in its History.`)
    }
    const byKey = new Map(sent.map((s) => [s.k, s]))
    apply(out.records, (r, cur) => {
      const k = key(r.kind, r.id)
      const s = byKey.get(k)
      // the server stored this seq for what was sent: it is the base from now on, whatever happens here
      meta.base[k] = r.seq
      if (!s) return r.data
      const changedSince = cur !== s.ref
      if (!changedSince) { dirty.delete(k); return r.data }
      // changed again while it was in flight: keep that copy, and fold in what the server merged into it, text, date, folder and all
      if (!s.rec.data || !r.data || !cur || JSON.stringify(s.rec.data) === JSON.stringify(r.data)) return 'keep'
      return mergeFields(s.rec.data, r.data, cur).data
    })
    saveMeta()
    patchState({ sync: 'idle' })
  } catch (e) {
    if ((e as Error).message !== 'signed out') { patchState({ sync: 'offline' }); schedule(15_000) }
  } finally {
    pushing = false
    const now = records(getState().doc)
    if ([...dirty].some((k) => !isRefused(k, now)) && getState().sync === 'idle') schedule()
  }
}

/** What here the server does not have, refused records too: signing out would lose it. */
export const unsent = () => [...dirty]
/** Whether a change here is still on its way: until its answer is in, what the server has is not known. */
export const sending = () => { const now = records(getState().doc); return pushing || [...dirty].some((k) => !isRefused(k, now)) }

export async function signIn(user: string, pass: string): Promise<string | null> {
  const r = await fetch('/api/login', { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ user, pass }) })
  if (!r.ok) return ((await r.json().catch(() => ({}))) as { error?: string }).error ?? 'Could not sign in'
  patchState({ auth: true })
  await pull()
  return null
}

let stream: EventSource | null = null
function listen() {
  stream?.close()
  stream = new EventSource('/api/live?device=' + encodeURIComponent(tab))
  // a pull already under way may have read before this change: look again after it
  stream.addEventListener('sync', () => void (pulling ? pulling.then(pull) : pull()))
}
/** Another tab of this browser wrote the bookmark they share. What it has not sent is taken over, so this tab
 *  writing last does not drop those marks; what it has sent comes from the server like anything else. */
function fromTab() {
  try {
    const m = JSON.parse(localStorage.getItem(META_KEY) ?? '') as Meta
    const theirs = records(JSON.parse(localStorage.getItem('stash8') ?? '') as Doc), mine = records(getState().doc)
    const recs = m.dirty.filter((k) => !dirty.has(k) && JSON.stringify(theirs.get(k)?.data) !== JSON.stringify(mine.get(k)?.data))
      .map((k) => ({ kind: k.slice(0, k.indexOf(':')) as Kind, id: k.slice(k.indexOf(':') + 1), seq: m.base[k], data: theirs.get(k)?.data ?? null }))
    apply(recs, (r) => {
      const k = key(r.kind, r.id)
      if (r.seq !== undefined) meta.base[k] = r.seq
      dirty.add(k)
      return r.data
    })
    if (recs.length) schedule()
  } catch { /* signed out there, or half cleared: the next pull says */ }
}
export function startSync() {
  addEventListener('storage', (e) => { if (e.key === META_KEY && e.newValue) fromTab() })
  void pull()
  addEventListener('focus', () => void pull())
  addEventListener('online', () => { void pull(); listen() })
  setInterval(() => void pull(), 60_000)
  // the marks with the text, or an edit made just before closing is never sent
  const leave = () => { if (dirty.size) { clearTimeout(markTimer); saveMeta(); void push() } }
  addEventListener('beforeunload', leave)
  // ⌘Q in the Mac app and a phone being locked never run beforeunload
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') leave() })
}
