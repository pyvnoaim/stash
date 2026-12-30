/**
 * Stash 8's document: notes in folders, and nothing else to choose between.
 *
 * A note is markdown. Its first line is its title (`# Title`), `#tags` live in the text, and a
 * checkbox can carry a date (`- [ ] call the bank @2026-12-04`). The note itself can also have a
 * date and a star, which put it in Focus (a list only Claude's tools show). Subscriptions ride along
 * unchanged.
 *
 * `migrate` turns a Stash 7 document into this one without dropping anything: every item becomes a
 * note or a checkbox in one, the trash stays the trash, projects become folders under the same ids.
 */
import { fold } from './format.ts'
import * as core from './core.ts'
import { repeatLabel } from './parse.ts'

export interface Note {
  id: string
  /** Markdown. The first line is the title, as `# Title`. */
  body: string
  /** A folder id, or null for none. */
  folder: string | null
  /** 'YYYY-MM-DD' or null. */
  due: string | null
  /** In Focus since then (`true` from before the time was kept). */
  star?: true | number
  /** Waiting on someone or something: out of Focus until it is not. */
  waiting?: true
  /** When it was finished. A done note leaves Focus and keeps its star and date. */
  done?: number
  created: number
  edited: number
  /** Set while the note is in the trash; the sweep empties it after TRASH_DAYS. */
  deletedAt?: number
  /**
   * What Stash 7 knew about the item that this format has no place for yet: a time on its date,
   * a repeat, a flag. Kept so nothing is lost on the way over; the UI ignores it.
   */
  was?: { at?: string, repeat?: string, flag?: true }
}

export interface Folder {
  id: string
  name: string
  parent: string | null
  color: string | null
  /** Its place among its siblings in the sidebar; without one, the order it was made in. */
  order?: number
  /** Where its notes lie on its canvas and how wide they are, by note id; one that is not here goes to the first free place. */
  board?: Record<string, [x: number, y: number, w: number]> | null
}

export interface Doc {
  v: 2
  notes: Note[]
  folders: Folder[]
  subs: core.Sub[]
  deletes: core.Delete[]
}

export const TRASH_DAYS = core.TRASH_DAYS

const localToday = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60_000).toISOString().slice(0, 10)
const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday']
/** `today`, `tomorrow`, `fri`, `friday` → 'YYYY-MM-DD', the next such day; `nextweek` → next Monday;
 *  `3d`, `2w` → that many days or weeks on; `24.12` → the next 24 December, `24.12.2027` that one; a
 *  date passes through. Anything else, or a day that doesn't exist (`31.02`), is null. */
export function resolveDay(word: string, today = localToday()): string | null {
  const w = word.toLowerCase()
  // Date rolls 31.02 over into March; a day that doesn't exist is no date
  const real = (x: string) => { const t = new Date(x + 'T12:00:00Z'); return !isNaN(+t) && t.toISOString().slice(0, 10) === x ? x : null }
  if (/^\d{4}-\d{2}-\d{2}$/.test(w)) return real(w)
  const d = new Date(today + 'T12:00:00')
  const iso = () => d.toISOString().slice(0, 10)
  if (w === 'today') return today
  if (w === 'tomorrow' || w === 'tmr') { d.setDate(d.getDate() + 1); return iso() }
  if (w === 'nextweek') { d.setDate(d.getDate() + ((8 - d.getDay()) % 7 || 7)); return iso() }
  const n = w.match(/^(\d{1,3})([dw])$/)
  if (n) { d.setDate(d.getDate() + +n[1] * (n[2] === 'w' ? 7 : 1)); return iso() }
  const dm = w.match(/^(\d{1,2})\.(\d{1,2})(?:\.(\d{4})?)?$/)
  if (dm) {
    const pad = (x: string) => x.padStart(2, '0')
    const on = (y: string | number) => `${y}-${pad(dm[2])}-${pad(dm[1])}`
    let out = on(dm[3] ?? today.slice(0, 4))
    if (!dm[3] && out < today) out = on(+today.slice(0, 4) + 1)
    return real(out)
  }
  const i = WEEKDAYS.findIndex((x) => w.length >= 3 && x.startsWith(w))
  if (i < 0) return null
  d.setDate(d.getDate() + (((i - d.getDay()) + 7) % 7 || 7))
  return d.toISOString().slice(0, 10)
}

/** Where a task stands in Focus: late, being worked on (starred, or due today), due within a week, or not in Focus. */
export function focusOf(due: string | null, star: boolean, today: string): 'late' | 'now' | 'soon' | null {
  if (due && due < today) return 'late'
  if (star || due === today) return 'now'
  if (!due) return null
  const week = new Date(today + 'T12:00:00'); week.setDate(week.getDate() + 7)
  return due <= week.toISOString().slice(0, 10) ? 'soon' : null
}

export const titleOf = (n: Pick<Note, 'body'>) => n.body.split('\n', 1)[0].replace(/^#\s+/, '').trim()

/** The colours a folder can have: muted, each a token in src/app8/app.css (`--f-red`…) set per theme. */
export const FOLDER_COLORS = ['red', 'orange', 'yellow', 'green', 'teal', 'blue', 'purple', 'pink'] as const
/* Stash 7 stored any hex colour; it shows as the one of the eight closest in hue, so an old
   bright red sits as quietly as the rest. Grey and other hueless colours show as none. */
const HUES: [typeof FOLDER_COLORS[number], number][] = [['red', 5], ['orange', 30], ['yellow', 52], ['green', 120], ['teal', 175], ['blue', 215], ['purple', 275], ['pink', 330]]
export function nearestColor(c: string | null): string | null {
  if (!c || (FOLDER_COLORS as readonly string[]).includes(c)) return c
  const m = c.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i)
  if (!m) return null
  const h = m[1].length === 3 ? [...m[1]].map((x) => x + x).join('') : m[1]
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) / 255)
  const max = Math.max(r, g, b), d = max - Math.min(r, g, b)
  if (d < 0.1) return null
  const hue = (max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4) * 60
  const dist = (x: number) => Math.min(Math.abs(hue - x), 360 - Math.abs(hue - x))
  return HUES.reduce((a, b) => (dist(b[1]) < dist(a[1]) ? b : a))[0]
}

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

type Places = Pick<Doc, 'notes' | 'folders'>
export const folderPath = (d: Pick<Doc, 'folders'>, id: string | null): string => {
  const f = d.folders.find((x) => x.id === id)
  if (!f) return 'No folder'
  const p = f.parent ? d.folders.find((x) => x.id === f.parent) : null
  return p ? p.name + ' / ' + f.name : f.name
}
/** A note by where it is: "Projects / kova / ideas". */
export const pathOf = (d: Pick<Doc, 'folders'>, n: Note) => (n.folder ? folderPath(d, n.folder) + ' / ' : '') + (titleOf(n) || 'Untitled')

/** A name as a link can hold it: a ] in it would end the link early. */
const linkable = (s: string) => s.replace(/[[\]]/g, '')

/** What [[links]] mean in a document. `to`: the notes a link's text names, by path ("Projects / kova / todo")
 *  or else by title; several when notes share it. `ref`: the text that names a note, its title, or its
 *  path when the title alone would name another note too. `shared`: whether another note has its title. */
export function linker(d: Places) {
  const paths = new Map<string, Note[]>(), titles = new Map<string, Note[]>()
  const put = (m: Map<string, Note[]>, name: string, n: Note) => { const k = linkable(name).toLowerCase(), l = m.get(k); if (l) l.push(n); else m.set(k, [n]) }
  const name = (n: Note) => titleOf(n) || 'Untitled'
  for (const n of d.notes) if (!n.deletedAt) { put(paths, pathOf(d, n), n); put(titles, name(n), n) }
  const to = (text: string): Note[] => { const k = linkable(text).toLowerCase(); return paths.get(k) ?? titles.get(k) ?? [] }
  return {
    to,
    shared: (n: Note) => (titles.get(linkable(name(n)).toLowerCase())?.length ?? 0) > 1,
    ref: (n: Note) => { const hit = to(name(n)); return linkable(hit.length === 1 && hit[0].id === n.id ? name(n) : pathOf(d, n)) },
  }
}

/** `after` with every [[link]] still on the note it named in `before`, when a rename, a move or a new note
 *  changed what its text means. A link that named several notes, or none, stays as it is. */
export function followLinks<D extends Places>(before: Places, after: D): D {
  const was = linker(before), is = linker(after), now = new Map(after.notes.map((n) => [n.id, n]))
  // a path to a note in the trash follows its folder, so the link works again once the note is restored
  const trashed = new Map(before.notes.filter((n) => n.deletedAt).map((n) => [linkable(pathOf(before, n)).toLowerCase(), n.id]))
  let moved = false
  const notes = after.notes.map((n) => {
    if (n.deletedAt) return n
    const body = n.body.replace(/\[\[([^\]]+)\]\]/g, (all, text: string) => {
      const old = was.to(text)
      if (!old.length) {
        const gone = now.get(trashed.get(linkable(text).toLowerCase()) ?? '')
        const path = gone && linkable(pathOf(after, gone))
        return !path || path.toLowerCase() === linkable(text).toLowerCase() || is.to(path).some((x) => x.id !== gone.id) ? all : `[[${path}]]`
      }
      const note = old.length === 1 ? now.get(old[0].id) : undefined
      if (!note || note.deletedAt) return all
      const hit = is.to(text)
      return hit.length === 1 && hit[0].id === note.id ? all : `[[${is.ref(note)}]]`
    })
    if (body === n.body) return n
    moved = true
    // its words did not change, only where a link points: `edited` stays, so it does not jump up the list
    return { ...n, body }
  })
  return moved ? { ...after, notes } : after
}

const DATE = /@(\d{4}-\d{2}-\d{2})/
/** The open tasks in a note's text: every unticked checkbox, and every bullet with a date, but nothing in a code block. `line` counts from 0. */
export function tasksIn(body: string) {
  let code = false
  return body.split(/\r?\n/).flatMap((l, line) => {
    if (/^\s*```/.test(l)) code = !code
    // a checkbox is only ever `- [ ]`; a bullet may be a `*`, as in the editor
    const m = code ? null : l.match(/^\s*(?:- (?!\[[xX]\] )(?:(\[ \]) )?|\* (?!\[[xX]\] ))(.*)$/)
    const due = m?.[2].match(DATE)?.[1] ?? null
    return m && (m[1] || due) ? [{ line, text: m[2].replace(DATE, '').trim(), due }] : []
  })
}

/** The points a list still has: its bullets and unticked checkboxes, each with the lines under it (`end` is the line after them),
 *  not the ones under them as points of their own, nor any in a code block, nor the title. `line` counts from 0. */
export function pointList(body: string) {
  const out: { line: number, end: number, text: string, box: boolean }[] = [], ls = body.split(/\r?\n/)
  let code = false, open = false   // `open`: an indented line still belongs to the last point
  ls.forEach((l, line) => {
    const was = code
    if (/^\s*```/.test(l)) code = !code
    // a code block under a point goes with it whole, or half of one would be left behind
    if (was) { if (open) out[out.length - 1].end = line + 1; return }
    if (!l.trim()) return
    const m = code || !line ? null : l.match(/^(?:[-*+]|\d+[.)]) +(?!\[[ xX]\]\s*$)(?!\[[xX]\] )(\[ \] )?(\S.*)$/)
    if (m) { out.push({ line, end: line + 1, text: m[2], box: !!m[1] }); open = true }
    else if (open && /^\s+\S/.test(l)) out[out.length - 1].end = line + 1
    else open = false
  })
  return out
}
export const pointsIn = (body: string) => pointList(body).length

/** Point `i` of a note taken out, with what is under it. */
export function cutPoint(body: string, i: number) {
  const p = pointList(body)[i], ls = body.split('\n')
  if (!p) return { body, text: '' }
  return { text: ls.splice(p.line, p.end - p.line).join('\n'), body: ls.join('\n') }
}
/** A point put in as the one at `i`, right after the one before it (a heading may follow that); into a note without one it starts it. */
export function putPoint(body: string, text: string, i: number) {
  const all = pointList(body), ls = body.split('\n')
  // addLines knows the place, but would make a bullet of every line
  if (!all.length) return addLines(body, '\0').replace(/^.*\0.*$/m, () => text)
  ls.splice(i > 0 ? all[Math.min(i, all.length) - 1].end : all[0].line, 0, text)
  return ls.join('\n')
}

/** A task line with its date set to `due` (in place of the one it has, else at the end), or taken away. */
export const withDue = (line: string, due: string | null) => {
  const at = /@\d{4}-\d{2}-\d{2}/
  // taking it away keeps the checkbox's own space, so `- [ ] @date` stays a task
  if (!due) return line.replace(/(\[[ xX]\] )@\d{4}-\d{2}-\d{2} ?/, '$1').replace(/ *@\d{4}-\d{2}-\d{2}/, '')
  return at.test(line) ? line.replace(at, '@' + due) : `${line.trimEnd()} @${due}`
}

/** Where `title` first stands in a note's text as a word of its own, or null. Never in its title
 *  line, a [[link]], inline code, a markdown link's address, a bare URL, a file name (TODO.md) or a #tag: wrapping any of
 *  those in [[ ]] would break it. Titles under 4 letters never count: "Car" would turn up everywhere. */
export function mentionIn(body: string, title: string): { at: number, len: number } | null {
  const start = body.indexOf('\n')
  if (title.trim().length < 4 || start < 0) return null
  const skip = '\\[\\[[^\\]]*\\]\\]|`[^`\\n]*`|\\]\\([^)]*\\)|https?:\\/\\/\\S+'
  const re = new RegExp(`${skip}|(?<![\\p{L}\\p{N}#/_-])(${esc(title.trim())})(?![\\p{L}\\p{N}_-]|\\.[\\p{L}\\p{N}])`, 'giu')
  re.lastIndex = start
  for (let m; (m = re.exec(body));) if (m[1] !== undefined) return { at: m.index, len: m[1].length }
  return null
}

/** `#tag` words in the text, lower case, each once. A heading's `# ` is not a tag, nor is `#8673`. */
/** Whether a note answers a search: every word typed is in its text or its folder's path, in any order.
 *  2 when title and path hold them all (the note is named by the search), 1 for the text, 0 for no. */
export function hits(q: string, body: string, path: string): 0 | 1 | 2 {
  const words = fold(q).split(/\s+/).filter(Boolean)
  const text = fold(body), name = fold(path) + ' ' + text.split('\n', 1)[0]
  return words.every((w) => name.includes(w)) ? 2 : words.every((w) => name.includes(w) || text.includes(w)) ? 1 : 0
}

const ITEM = /^\s*([-*+]|\d+[.)]) /
/** Adds each line of `text` to a note's own list: the one above its first heading or rule, before
 *  a last line of tags. As bullets, or as checkboxes where that list is one. */
export function addLines(body: string, text: string) {
  const ls = body.split('\n')
  let code = false   // a # or --- between ``` fences is code, not the list's end
  const stop = ls.findIndex((l, i) => (/^\s*```/.test(l) && (code = !code), i > 0 && !code) && /^(#{1,3} |(-{3,}|\*{3,}|_{3,})\s*$)/.test(l))
  let at = stop < 0 ? ls.length : stop
  while (at > 1 && /^\s*(#[\p{L}\p{N}_-]+\s*)*$/u.test(ls[at - 1])) at--
  const head = ls.slice(0, at), tail = ls.slice(at), last = head[at - 1]
  const box = /^\s*- \[[ xX]\] /.test(last) ? '- [ ] ' : '- '
  const given = text.replace(/\t/g, '  ').split('\n').filter((l) => l.trim())
  // sub-points stay under their point: the first line stands at the edge, each other at most one step under the one before
  const over: number[] = []
  const items = given.map((l) => {
    const t = l.trim(), at = l.length - l.trimStart().length
    while (over.length && over[over.length - 1] >= at) over.pop()
    over.push(at)
    return '  '.repeat(over.length - 1) + (/^- \[[ xX]\] /.test(t) ? t : box + t.replace(ITEM, ''))
  })
  if (!items.length) return body
  return [...head, ...(at > 1 && ITEM.test(last) ? [] : ['']), ...items, ...(tail[0]?.trim() ? [''] : []), ...(tail.length ? tail : [''])].join('\n')
}

/** Lines moved from one note into another: list items and plain lines join its list; anything with a shape of
 *  its own (code, a heading, a quote, a picture, paragraphs) goes to its end as it stands. */
export function takeLines(body: string, text: string) {
  const own = /^\s*(```|#{1,6} |> |!\[|\||(-{3,}|\*{3,}|_{3,})\s*$)/m.test(text) || /\S[^\n]*\n\s*\n\s*\S/.test(text)
  if (!own) return addLines(body, text)
  const ls = body.trimEnd().split('\n')
  let at = ls.length
  while (at > 1 && /^\s*(#[\p{L}\p{N}_-]+\s*)*$/u.test(ls[at - 1])) at--
  const tags = ls.slice(at).join('\n').trim()
  return [ls.slice(0, at).join('\n'), text.replace(/^(\s*\n)+|\s+$/g, ''), ...(tags ? [tags] : [])].join('\n\n') + '\n'
}

export const tagsOf = (body: string) =>
  [...new Set([...body.matchAll(/(?:^|\s)#(\p{L}[\p{L}\p{N}_-]*)/gu)].map((m) => m[1].toLowerCase()))]

const tagLine = (tags: string[], has: string) => {
  const missing = tags.filter((t) => !tagsOf(has).includes(t.toLowerCase()))
  return missing.length ? missing.map((t) => '#' + t).join(' ') : ''
}

/** One line of a checklist for a task with no page: its text, its date, its tags. */
function checkbox(it: core.Item): string {
  const parts = [`- [ ] ${it.text.trim()}`]
  if (it.due) parts.push('@' + it.due)
  /* What Stash 8 has no field for stays readable on the line itself, so nothing is lost: the hour,
     the repeat ("every month"), the flag. */
  const extra = [it.at, it.repeat && repeatLabel(it.repeat), it.flag && 'flagged'].filter(Boolean)
  if (extra.length) parts.push(`(${extra.join(', ')})`)
  const tags = tagLine(it.tags, it.text)
  if (tags) parts.push(tags)
  return parts.join(' ')
}

function noteFrom(it: core.Item & { delAt?: number }): Note {
  const tags = tagLine(it.tags, it.text + '\n' + it.note)
  const body = ['# ' + it.text.trim(), it.note.trim(), tags].filter(Boolean).join('\n\n') + '\n'
  const was: Note['was'] = {}
  if (it.at) was.at = it.at
  if (it.repeat) was.repeat = it.repeat
  if (it.flag) was.flag = true
  return {
    id: it.id, body, folder: it.pid, due: it.due, created: it.ts, edited: it.editedAt ?? it.ts,
    ...(it.delAt ? { deletedAt: it.delAt } : {}),
    ...(Object.keys(was).length ? { was } : {}),
  }
}

/**
 * Stash 7 → Stash 8. Anything `core.load` accepts comes out as a whole Doc.
 *
 * - An idea or a note becomes a note: its line is the title, its page the text, its tags a last line.
 * - A task with a page becomes a note the same way, dated with the task's date.
 * - Tasks with no page are what a checklist is made of: one "Tasks" note per folder (and one for
 *   no folder), a `- [ ]` line each, the date as `@YYYY-MM-DD`. Its id is stable (`tasks-<folder>`),
 *   so migrating twice gives the same note rather than a second one.
 * - Finished tasks are left behind, paged or not: the user's call, the backup still has them.
 * - The trash keeps its items as notes with `deletedAt`, paged or not.
 */
export function migrate(data: unknown): Doc {
  const st = core.load(data)
  const notes: Note[] = []
  const lists = new Map<string, core.Item[]>()
  for (const it of st.items) {
    if (it.done) continue
    if (it.type === 'task' && !it.note.trim()) {
      const key = it.pid ?? ''
      lists.set(key, [...(lists.get(key) ?? []), it])
    } else notes.push(noteFrom(it))
  }
  for (const [pid, tasks] of lists) {
    const folder = pid ? st.projects.find((p) => p.id === pid) : null
    notes.push({
      id: 'tasks-' + (pid || 'none'),
      body: `# ${folder ? folder.name + ' tasks' : 'Tasks'}\n\n${tasks.map(checkbox).join('\n')}\n`,
      folder: pid || null,
      due: null,
      created: Math.min(...tasks.map((t) => t.ts)),
      edited: Math.max(...tasks.map((t) => t.editedAt ?? t.ts)),
    })
  }
  for (const it of st.trash) notes.push(noteFrom(it))
  return {
    v: 2,
    notes,
    folders: st.projects.map((p) => ({ id: p.id, name: p.name, parent: p.parent, color: p.color })),
    subs: st.subs,
    deletes: st.deletes,
  }
}

/** Every Stash 7 item and where it ended up, so a migration can be checked rather than trusted. */
export function account(data: unknown, doc: Doc) {
  const st = core.load(data)
  const lost: string[] = []
  let done = 0
  const inBody = (text: string) => doc.notes.some((n) => n.body.includes(text.trim()))
  for (const it of [...st.items, ...st.trash]) {
    if (it.done && !('delAt' in it)) { done++; continue }
    const kept = doc.notes.some((n) => n.id === it.id) || inBody(it.text)
    if (!kept) lost.push(it.id + ' ' + it.text)
  }
  return {
    items: st.items.length, trash: st.trash.length, projects: st.projects.length, subs: st.subs.length,
    notes: doc.notes.filter((n) => !n.deletedAt).length, trashed: doc.notes.filter((n) => n.deletedAt).length,
    checklists: doc.notes.filter((n) => n.id.startsWith('tasks-')).length,
    folders: doc.folders.length, done, lost,
  }
}
