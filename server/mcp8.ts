/**
 * Claude's tools over Stash 8: notes, folders and subscriptions through `/api/sync`, the same route
 * every device uses. The records are kept between calls and only what changed since is fetched
 * (`since=<seq>`), and a write pushes only the records it touched, each with the seq it read, so an
 * edit racing a device is merged by the server like any other.
 */
import { randomUUID } from 'node:crypto'
import { fold } from '../src/lib/format.ts'
import { addLines, focusOf, followLinks, hits, resolveDay, tagsOf, titleOf, type Folder, type Note } from '../src/lib/notes.ts'

type Api = (path: string, init?: RequestInit) => Promise<Response>
interface Rec { kind: 'note' | 'folder' | 'sub', id: string, seq: number, data: any }
type NoteRec = Rec & { data: Note }

const READS = { readOnlyHint: true, destructiveHint: false, idempotentHint: true }
const str = { type: 'string' }
const DATE_RE = /@(\d{4}-\d{2}-\d{2})/

const localToday = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60_000).toISOString().slice(0, 10)

export function tools8(api: Api) {
  /* ---------- the records, kept between calls ---------- */
  let seq = 0
  const cache = new Map<string, Rec>()
  /* Only a pull moves `seq`: a push answers with the seqs of the records it wrote, and jumping to
     those would skip whatever other devices wrote in between, for good. */
  const keep = (recs: Rec[]) => {
    for (const r of recs) if (r.data) cache.set(r.kind + ':' + r.id, r); else cache.delete(r.kind + ':' + r.id)
  }
  async function pull() {
    const r = await api('/api/sync?since=' + seq)
    if (!r.ok) throw new Error(`GET /api/sync: ${r.status}`)
    const j = await r.json() as { seq: number, records: Rec[] }
    keep(j.records)
    seq = Math.max(seq, j.seq, ...j.records.map((x) => x.seq))
    const all = [...cache.values()]
    return {
      notes: all.filter((x) => x.kind === 'note') as NoteRec[],
      folders: all.filter((x) => x.kind === 'folder') as (Rec & { data: Folder })[],
      subs: all.filter((x) => x.kind === 'sub'),
    }
  }
  async function push(records: { kind: Rec['kind'], id: string, base: number | null, data: unknown }[]) {
    const r = await api('/api/sync', { method: 'POST', body: JSON.stringify({ device: 'stash-mcp', records }) })
    const j: any = await r.json().catch(() => ({}))
    if (!r.ok) throw new Error(`POST /api/sync: ${j.error ?? r.status}`)
    if (j.rejected?.length) throw new Error(`not saved: ${j.rejected.map((x: { error: string }) => x.error).join(', ')}`)
    keep(j.records)
    return j as { records: Rec[], clashes: string[] }
  }

  /* ---------- finding things ---------- */
  type Pulled = Awaited<ReturnType<typeof pull>>
  const pathOf = (d: Pulled, id: string | null) => {
    const f = d.folders.find((x) => x.id === id)?.data
    if (!f) return null
    const p = f.parent ? d.folders.find((x) => x.id === f.parent)?.data : null
    return p ? `${p.name} / ${f.name}` : f.name
  }
  const folderId = (d: Pulled, name: unknown) => {
    if (name === undefined || name === null || name === '') return null
    const want = String(name).toLowerCase()
    const f = d.folders.find((x) => x.id === name || x.data.name.toLowerCase() === want || pathOf(d, x.id)?.toLowerCase() === want)
    if (!f) throw new Error(`no folder "${name}". Folders: ${d.folders.map((x) => pathOf(d, x.id)).join(', ') || 'none'}`)
    return f.id
  }
  /** By id, then exact title, then folder and title, then a title that contains it; only if one note does. */
  const findNote = (d: Pulled, ref: unknown) => {
    const want = String(ref ?? '').trim().toLowerCase()
    const live = d.notes.filter((x) => !x.data.deletedAt)
    const byId = d.notes.find((x) => x.id === ref)
    if (byId) return byId
    // every project has its own "ideas": a title alone may name several, "kova / ideas" names one
    const full = (x: NoteRec) => [pathOf(d, x.data.folder), titleOf(x.data)].filter(Boolean).join(' / ')
    const path = ' / ' + want.replace(/\s*\/\s*/g, ' / ')
    let near = live.filter((x) => titleOf(x.data).toLowerCase() === want)
    if (!near.length) near = live.filter((x) => (' / ' + full(x)).toLowerCase().endsWith(path))
    if (!near.length) near = live.filter((x) => titleOf(x.data).toLowerCase().includes(want))
    if (near.length === 1) return near[0]
    if (near.length > 1) throw new Error(`"${ref}" matches ${near.length} notes: ${near.slice(0, 6).map((x) => `"${full(x)}" (${x.id})`).join(', ')}. Use the id, or folder / title.`)
    throw new Error(`no note "${ref}". Search with stash_read { query } to find it.`)
  }
  /** The notes to push when `note` (new or changed) or `folder` (renamed) is saved: itself, and those whose [[links]] follow it. */
  const withLinks = (d: Pulled, note?: Note, folder?: Folder) => {
    const notes = d.notes.map((x) => x.data), folders = d.folders.map((x) => x.data)
    const next = !note ? notes : notes.some((n) => n.id === note.id) ? notes.map((n) => (n.id === note.id ? note : n)) : [...notes, note]
    const after = followLinks({ notes, folders }, { notes: next, folders: folders.map((f) => (f.id === folder?.id ? folder : f)) })
    const own = after.notes.filter((n) => n.id === note?.id), others = after.notes.filter((n) => n.id !== note?.id && !notes.includes(n))
    return [...own, ...others].map((n) => ({ kind: 'note' as const, id: n.id, base: d.notes.find((x) => x.id === n.id)?.seq ?? null, data: n }))
  }
  const brief = (d: Pulled) => (n: NoteRec) => ({
    id: n.id, title: titleOf(n.data), folder: pathOf(d, n.data.folder),
    ...(n.data.due && { due: n.data.due }), ...(n.data.star && { focus: true }), ...(n.data.waiting && { waiting: true }), ...(n.data.done && { done: new Date(n.data.done).toISOString().slice(0, 10) }), edited: new Date(n.data.edited).toISOString().slice(0, 16).replace('T', ' '),
    ...(tagsOf(n.data.body).length && { tags: tagsOf(n.data.body) }),
  })
  /** The lines of a note that contain the query, numbered, trimmed to something worth reading. */
  const snippets = (body: string, q: string) => {
    const words = fold(q).split(/\s+/), lines = fold(body).split('\n').slice(1)
    const all = lines.some((l) => words.every((w) => l.includes(w)))   // lines with every word, else with any
    return body.split('\n').flatMap((l, i) => {
    const low = fold(l)
    if (i === 0 || !(all ? words.every((w) => low.includes(w)) : words.some((w) => low.includes(w)))) return []
    const at = Math.min(...words.map((w) => low.indexOf(w)).filter((x) => x >= 0))
    const s = l.length <= 160 ? l : (at > 60 ? '…' : '') + l.slice(Math.max(0, at - 60), at + 100) + (at + 100 < l.length ? '…' : '')
    return [{ line: i + 1, text: s.trim() }]
    }).slice(0, 3)
  }
  const date = (v: unknown) => {
    if (v === null || v === '') return null
    const d = resolveDay(String(v))
    if (!d) throw new Error(`not a date: "${v}". Use YYYY-MM-DD, today, tomorrow, a weekday, nextweek, 3d, 2w or 24.12.`)
    return d
  }
  /** `@friday` written in a line becomes `@2026-12-04`, the form the app reads. */
  const datesIn = (s: string) => s.replace(/(?<!\S)@([a-zA-Z]+|\d{4}-\d{2}-\d{2}|\d{1,3}[dw]|\d{1,2}\.\d{1,2}(?:\.\d{4})?)(?!\w|\.\d)/g, (m, w) => { const d = resolveDay(w); return d ? '@' + d : m })

  /** Every open checkbox, every bullet with a date, and every note with a date or a star. */
  function tasks(d: Pulled) {
    const rows = d.notes.filter((n) => !n.data.deletedAt && !n.data.done && !n.data.waiting).flatMap((n) => {
      const out = n.data.body.split('\n').flatMap((l: string, i: number) => {
        const m = l.match(/^\s*- (?!\[[xX]\] )(?:(\[ \]) )?(.*)$/)?.slice(1)
        const due = m?.[1].match(DATE_RE)?.[1] ?? null
        if (!m || !(m[0] || due)) return []
        return [{ text: m[1].replace(DATE_RE, '').trim(), due, note: titleOf(n.data), noteId: n.id, line: i + 1 }]
      })
      if (n.data.due || n.data.star) out.push({ text: titleOf(n.data) + ' (the note itself)', due: n.data.due, note: titleOf(n.data), noteId: n.id, line: 1, ...(n.data.star && { star: true }) })
      return out
    })
    return rows.sort((a, b) => (a.due ?? '9999').localeCompare(b.due ?? '9999'))
  }

  return {
    stash_read: {
      annotations: { ...READS, title: 'Read notes' },
      description: 'Find and read notes. Pick ONE mode:\n'
        + '- `note`: one note in full (id, title, or `folder / title` where several share a title; a unique part of the title works too). Returns its markdown `body`, first line `# Title`.\n'
        + '- `query`: search titles, folders and text for every word, in any order; notes named by the search first, then newest edit. Each hit carries up to 3 matching `lines` with line numbers, so you often need not open the note. `#tag` as the query lists notes with that tag.\n'
        + '- `trash: true`: what is in the trash, with the days left before each is gone for good. `stash_edit { note, trash: false }` brings one back.\n'
        + '- `focus: true`: what is in Focus, a list only these tools show. `late` (date passed), `now` (starred, or due today), `upcoming` (due within 7 days). A note is the task; a dated bullet or checkbox counts too.\n'
        + '- `tasks`: every open checkbox, every dated bullet, and every note with a date or star. `all`, or `undated` for those with no date.\n'
        + '- `inbox: true`: notes with no folder yet, not done, waiting ones too, as in the app. `waiting: true`: notes waiting on someone.\n'
        + '- nothing: the newest notes and the folder list.\n'
        + '`folder` narrows `query` or the list to a folder and its sub-folders.',
      schema: {
        type: 'object',
        properties: {
          note: { type: 'string', description: 'id or title of the note to open' },
          query: { type: 'string', description: 'words to find, or #tag' },
          focus: { type: 'boolean', description: 'what is in Focus' },
          inbox: { type: 'boolean', description: 'notes with no folder yet' },
          waiting: { type: 'boolean', description: 'notes waiting on someone' },
          tasks: { type: 'string', enum: ['all', 'undated'] },
          trash: { type: 'boolean', description: 'list deleted notes' },
          folder: { type: 'string', description: 'folder name or path, e.g. "development / kova"' },
          limit: { type: 'integer', description: 'how many notes to list, default 50' },
        },
      },
      run: async (a: any) => {
        const d = await pull()
        if (a.note) {
          const n = findNote(d, a.note)
          return { ...brief(d)(n), body: n.data.body, ...(n.data.deletedAt && { inTrash: true }) }
        }
        if (a.trash) {
          const gone = d.notes.filter((n) => n.data.deletedAt).sort((x, y) => y.data.deletedAt! - x.data.deletedAt!)
          return { count: gone.length, notes: gone.map((n) => ({ id: n.id, title: titleOf(n.data), deleted: new Date(n.data.deletedAt!).toISOString().slice(0, 10), daysLeft: Math.max(0, 14 - Math.floor((Date.now() - n.data.deletedAt!) / 864e5)) })) }
        }
        if (a.focus) {
          const today = localToday(), g = { late: [] as unknown[], now: [] as unknown[], soon: [] as unknown[] }
          for (const { star, ...r } of tasks(d)) { const f = focusOf(r.due, !!star, today); if (f) g[f].push(r) }
          return { today, late: g.late, now: g.now, upcoming: g.soon }
        }
        if (a.tasks) {
          const t = tasks(d).filter((r) => a.tasks !== 'undated' || !r.due)
          return { today: localToday(), count: t.length, tasks: t }
        }
        let list = d.notes.filter((n) => !n.data.deletedAt)
        if (a.inbox) list = list.filter((n) => !n.data.folder && !n.data.done)
        if (a.waiting) list = list.filter((n) => n.data.waiting && !n.data.done)
        if (a.folder) {
          const id = folderId(d, a.folder)
          const kids = new Set([id, ...d.folders.filter((f) => f.data.parent === id).map((f) => f.id)])
          list = list.filter((n) => kids.has(n.data.folder))
        }
        const q = String(a.query ?? '').trim().toLowerCase()
        if (q) list = q.startsWith('#') ? list.filter((n) => tagsOf(n.data.body).includes(q.slice(1))) : list.filter((n) => hits(q, n.data.body, pathOf(d, n.data.folder) ?? ''))
        const rank = (n: NoteRec) => (q && !q.startsWith('#') ? hits(q, n.data.body, pathOf(d, n.data.folder) ?? '') : 0)
        list.sort((x, y) => rank(y) - rank(x) || y.data.edited - x.data.edited)
        const shown = list.slice(0, Number(a.limit ?? 50))
        return {
          count: list.length,
          notes: shown.map((n) => ({ ...brief(d)(n), ...(q && !q.startsWith('#') && { lines: snippets(n.data.body, q) }) })),
          ...(!q && { folders: d.folders.map((f) => pathOf(d, f.id)) }),
        }
      },
    },

    stash_capture: {
      annotations: { title: 'Write a note or add lines' },
      description: 'Write something down.\n'
        + '- Without `into`: a NEW note. First line of `text` is the title, the rest is its markdown body. `folder` files it.\n'
        + '- With `into` (id or title of an existing note): every line of `text` is added as a bullet to the list at the top of it (as a checkbox where that list is one; write `- [ ] …` for a checkbox of your own). Each project folder has a `todo` and an `ideas` note: name the folder, as in `kova / ideas`, and add to those rather than making a new note.\n'
        + 'In both, `@friday`, `@tomorrow` or `@2026-12-24` after a line gives it a date (it then shows in Focus once due within a week), and `#tag` tags it. `focus: true` stars a new note: it shows in Focus now.',
      schema: {
        type: 'object',
        properties: {
          text: { type: 'string', description: 'the title and body, or the lines to add' },
          into: { type: 'string', description: 'existing note to add the lines to: id, title, or folder / title' },
          folder: { type: 'string', description: 'folder for a new note' },
          focus: { type: 'boolean', description: 'star the new note, putting it in Focus' },
        },
        required: ['text'],
      },
      run: async (a: any) => {
        // the first line's indent stays: addLines reads the others against it
        const given = String(a.text ?? '').replace(/^(\s*\n)+|\s+$/g, ''), text = given.trim()
        if (!text) throw new Error('nothing to write')
        const d = await pull()
        if (a.into) {
          const n = findNote(d, a.into)
          const body = addLines(n.data.body, datesIn(given))
          await push([{ kind: 'note', id: n.id, base: n.seq, data: { ...n.data, body, edited: Date.now() } }])
          return { added: text.split('\n').filter((l) => l.trim()).length, to: [pathOf(d, n.data.folder), titleOf(n.data)].filter(Boolean).join(' / '), id: n.id }
        }
        const [title, ...rest] = text.split('\n')
        const note: Note = {
          id: randomUUID().slice(0, 8), body: `# ${title.replace(/^#\s*/, '')}\n\n${datesIn(rest.join('\n').trim())}\n`,
          folder: folderId(d, a.folder), due: null, ...(a.focus && { star: Date.now() }), created: Date.now(), edited: Date.now(),
        }
        await push(withLinks(d, note))
        return { created: { id: note.id, title: titleOf(note), folder: pathOf(d, note.folder) } }
      },
    },

    stash_edit: {
      annotations: { destructiveHint: true, title: 'Change a note' },
      description: 'Change one note (`note`: id or title). Prefer the smallest change:\n'
        + '- `replace: { find, with }`: swap an exact piece of text. Fails if it is not there; if it is there more than once, give more surrounding text or set `all: true`.\n'
        + '- `append`: add text at the end.\n'
        + '- `tick` / `untick`: check off or reopen the checkbox whose text contains this.\n'
        + '- `body`: replace the whole note (keep its first line `# Title`). Only when rewriting it all.\n'
        + '- `done` (true finishes the note: it leaves Focus, keeping its star and date; false reopens it), `focus` (true stars the note into Focus, false takes it out), `waiting` (true while it waits on someone: out of Focus; false when it can go on), `due` (a date, or null to clear), `folder` (name, or null for none), `trash` (true deletes, recoverable for 14 days; false restores).\n'
        + 'Several can be combined in one call.',
      schema: {
        type: 'object', required: ['note'],
        properties: {
          note: { type: 'string', description: 'id or title' },
          replace: { type: 'object', properties: { find: str, with: str, all: { type: 'boolean' } }, required: ['find', 'with'] },
          append: str, tick: str, untick: str, body: str,
          done: { type: 'boolean' }, focus: { type: 'boolean' }, waiting: { type: 'boolean' }, due: { type: ['string', 'null'] }, folder: { type: ['string', 'null'] }, trash: { type: 'boolean' },
        },
      },
      run: async (a: any) => {
        const d = await pull()
        const n = findNote(d, a.note)
        const next: Note = { ...n.data }
        if (typeof a.body === 'string') next.body = a.body.endsWith('\n') ? a.body : a.body + '\n'
        if (a.replace) {
          const find = String(a.replace.find ?? '')
          if (!find) throw new Error('replace.find is empty')
          const times = next.body.split(find).length - 1
          if (!times) throw new Error(`"${find}" is not in "${titleOf(n.data)}". Read the note first to copy the exact text.`)
          if (times > 1 && !a.replace.all) throw new Error(`"${find}" is in the note ${times} times. Add surrounding text to make it unique, or set all: true.`)
          next.body = a.replace.all ? next.body.split(find).join(String(a.replace.with)) : next.body.replace(find, () => String(a.replace.with))
        }
        if (typeof a.append === 'string') next.body = next.body.replace(/\s*$/, '') + '\n\n' + datesIn(a.append.trim()) + '\n'
        for (const [arg, from, to] of [['tick', ' ', 'x'], ['untick', 'x', ' ']] as const) {
          if (typeof a[arg] !== 'string') continue
          const lines = next.body.split('\n')
          const i = lines.findIndex((l) => l.includes(`- [${from}] `) && l.toLowerCase().includes(String(a[arg]).toLowerCase()))
          if (i < 0) throw new Error(`no ${from === ' ' ? 'open' : 'ticked'} checkbox containing "${a[arg]}" in "${titleOf(n.data)}"`)
          lines[i] = lines[i].replace(`- [${from}] `, `- [${to}] `)
          next.body = lines.join('\n')
        }
        if ('due' in a) next.due = date(a.due)
        if (a.focus === true) next.star = Date.now()
        if (a.waiting === true) next.waiting = true
        if (a.waiting === false) delete next.waiting
        if (a.done === true) next.done = Date.now()
        if (a.done === false) delete next.done
        if (a.focus === false) delete next.star
        if ('folder' in a) next.folder = folderId(d, a.folder)
        if (a.trash === true) next.deletedAt = Date.now()
        if (a.trash === false) delete next.deletedAt
        next.edited = Date.now()
        const out = await push(withLinks(d, next))
        return { saved: brief(d)({ ...n, data: out.records.find((r) => r.id === n.id)?.data ?? next }), ...(out.clashes.length && { note: 'someone edited the same lines at the same time; the newer edit was kept' }) }
      },
    },

    stash_folders: {
      annotations: { title: 'Folders' },
      description: 'List folders with how many notes each holds; or `create` one (optionally inside `parent`, one level deep); or `rename` one `to` a new name.',
      schema: { type: 'object', properties: { create: str, parent: str, rename: str, to: str } },
      run: async (a: any) => {
        const d = await pull()
        if (a.create) {
          const parent = folderId(d, a.parent)
          if (parent && d.folders.find((f) => f.id === parent)?.data.parent) throw new Error('folders nest one level deep: pick a top-level parent')
          const f: Folder = { id: randomUUID().slice(0, 8), name: String(a.create).trim(), parent, color: null }
          await push([{ kind: 'folder', id: f.id, base: null, data: f }])
          return { created: f.parent ? `${pathOf(d, f.parent)} / ${f.name}` : f.name }
        }
        if (a.rename) {
          const id = folderId(d, a.rename)!
          const f = d.folders.find((x) => x.id === id)!
          const to = String(a.to ?? '').trim()
          if (!to) throw new Error('rename needs `to`')
          const data = { ...f.data, name: to }
          await push([{ kind: 'folder', id, base: f.seq, data }, ...withLinks(d, undefined, data)])
          return { renamed: { from: f.data.name, to } }
        }
        return { folders: d.folders.map((f) => ({ path: pathOf(d, f.id), notes: d.notes.filter((n) => !n.data.deletedAt && n.data.folder === f.id).length })) }
      },
    },

    stash_subs: {
      annotations: { destructiveHint: true, title: 'Subscriptions' },
      description: 'Subscriptions and regular income. `list` (default) shows them with what each costs a month. '
        + '`add` needs name and cost; `update` and `remove` find one by `id` or `name`. '
        + 'Fields: name, cost (per cycle), cycle (weekly|monthly|quarterly|yearly), due (next charge, a date), kind (expense|income).',
      schema: {
        type: 'object',
        properties: {
          action: { type: 'string', enum: ['list', 'add', 'update', 'remove'] },
          id: str, name: str, cost: { type: 'number' }, cycle: { type: 'string', enum: ['weekly', 'monthly', 'quarterly', 'yearly'] }, due: str, kind: { type: 'string', enum: ['expense', 'income'] },
        },
      },
      run: async (a: any) => {
        const d = await pull()
        const action = String(a.action ?? 'list')
        const perYear: Record<string, number> = { weekly: 52, monthly: 12, quarterly: 4, yearly: 1 }
        if (action === 'list') {
          const subs = d.subs.map((s) => ({ ...s.data, perMonth: Math.round(s.data.cost * perYear[s.data.cycle] / 12 * 100) / 100 }))
          const out = subs.filter((s) => s.kind !== 'income')
          return { subs, monthlyOut: Math.round(out.reduce((n, s) => n + s.perMonth, 0) * 100) / 100 }
        }
        if (a.cycle && !perYear[a.cycle]) throw new Error(`cycle is one of ${Object.keys(perYear).join(', ')}`)
        if (action === 'add') {
          if (!a.name || typeof a.cost !== 'number') throw new Error('add needs name and cost')
          const s = { id: randomUUID().slice(0, 8), kind: a.kind === 'income' ? 'income' : 'expense', name: String(a.name), cost: a.cost, cycle: a.cycle ?? 'monthly', due: a.due ? date(a.due) : null }
          await push([{ kind: 'sub', id: s.id, base: null, data: s }])
          return { added: s }
        }
        const want = String(a.id ?? a.name ?? '').toLowerCase()
        const s = d.subs.find((x) => x.id === a.id || String(x.data.name).toLowerCase() === want)
        if (!s) throw new Error(`no subscription "${a.id ?? a.name}". Have: ${d.subs.map((x) => x.data.name).join(', ')}`)
        if (action === 'remove') { await push([{ kind: 'sub', id: s.id, base: s.seq, data: null }]); return { removed: s.data.name } }
        const next = { ...s.data, ...(a.name && { name: a.name }), ...(typeof a.cost === 'number' && a.cost !== s.data.cost && { cost: a.cost, was: s.data.cost }), ...(a.cycle && { cycle: a.cycle }), ...('due' in a && { due: a.due ? date(a.due) : null }), ...(a.kind && { kind: a.kind }) }
        await push([{ kind: 'sub', id: s.id, base: s.seq, data: next }])
        return { updated: next }
      },
    },
  }
}
