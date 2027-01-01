/**
 * Stash 8's state on this device: the document (notes, folders, subscriptions) and how this
 * window is set up (theme, sidebar, what is open). The document persists to localStorage for now;
 * sync to the server comes with the rebuilt server.
 */
import { useSyncExternalStore } from 'react'
import { fold, plain } from '../lib/format.ts'
import { unimport } from '../lib/merge.ts'
import { addLines, cutPoint, pointList, pointsIn, putPoint, FOLDER_COLORS, folderPath, followLinks, hits, linker, takeLines, mentionIn, migrate, nearestColor, pathOf, resolveDay, tagsOf, tasksIn, titleOf, withDue, type Doc, type Folder, type Note } from '../lib/notes.ts'

export type { Doc, Folder, Note }
export { FOLDER_COLORS, folderPath, linker, pathOf, tagsOf, titleOf }

export type View = { kind: 'notes', folder: string | null, tag: string | null, /** Inbox: no folder yet. */ only?: 'inbox' }
  | /** A folder's canvas; the Inbox's with null. */ { kind: 'board', folder: string | null }
  | { kind: 'due' } | { kind: 'subs' } | { kind: 'trash' } | { kind: 'settings' } | { kind: 'clips' } | { kind: 'writing' } | { kind: 'bots' } | { kind: 'agents' }

/** The pages that can be switched off in Settings; named as their View. */
export type Tool = 'writing' | 'agents' | 'bots' | 'subs'

export interface Ui {
  theme: 'system' | 'light' | 'dark'
  sidebar: boolean
  /** how large a note's text is; normal when not set */
  text?: 'small' | 'normal' | 'large'
  /** where the Inbox's notes lie on its canvas: it is no folder, so this stays on this device */
  inbox?: Folder['board']
  /** the Agents page's cost; shown unless switched off */
  cost?: boolean
  /** the tools switched off on this device, and how the Mac app's own settings stood before, to put back */
  off?: Tool[]
  was?: { writing?: 'on' | 'quiet' | 'off', agents?: { needs: boolean, done: number, asks?: boolean } }
}

/** `ready`: installed and waiting for a restart. `problem`: offline, bad (did not verify) or place (could not be put in place). */
export interface MacUpdate { version: string, ready?: string | null, problem?: 'offline' | 'bad' | 'place' | null }

export interface State {
  doc: Doc
  ui: Ui
  view: View
  sel: string | null
  q: string
  toast: { id: number, text: string, undo?: () => void, label?: string, stay?: boolean, strict?: boolean } | null
  /** what the server is serving against what is running: null until it has been asked */
  update: 'current' | 'app' | 'new' | null
  /** the Mac app around the page: null in a browser, or from an app too old to say */
  app: MacUpdate | null
  /** signed in to the server: null until asked, false shows the sign-in */
  auth: boolean | null
  /** what sync is doing, for the one quiet line that says so */
  sync: 'idle' | 'saving' | 'offline'
}

const DOC_KEY = 'stash8'
const UI_KEY = 'stash8-ui'
/** Where you were (the page, the open note), so a relaunch opens there rather than on Notes. */
const AT_KEY = 'stash8-at'
const empty: Doc = { v: 2, notes: [], folders: [], subs: [], deletes: [] }

function read<T>(key: string, fallback: T): T {
  try { const raw = localStorage.getItem(key); return raw ? { ...fallback, ...JSON.parse(raw) } : fallback } catch { return fallback }
}

const notesView: View = { kind: 'notes', folder: null, tag: null, only: 'inbox' }
const startDoc: Doc = read(DOC_KEY, empty)
/** The page and note saved at AT_KEY, as long as they still exist: a deleted note or folder, or a Mac-only page outside the app, opens on Notes. */
function startAt(doc: Doc): { view: View, sel: string | null } {
  const at = read<{ view: View, sel: string | null }>(AT_KEY, { view: notesView, sel: null })
  const v = at.view
  const inApp = !!(window as { webkit?: { messageHandlers?: { stash?: unknown } } }).webkit?.messageHandlers?.stash
  // by name: a page an older version saved (Focus, Waiting, Graph) may be gone
  const ok = v && ['notes', 'board', 'due', 'subs', 'trash', 'settings', 'clips', 'writing', 'bots', 'agents'].includes(v.kind)
    && (v.kind !== 'notes' || !v.only || v.only === 'inbox')
    && ((v.kind !== 'notes' && v.kind !== 'board') || !v.folder || doc.folders.some((f) => f.id === v.folder))
    && ((v.kind !== 'clips' && v.kind !== 'writing' && v.kind !== 'agents') || inApp)
  const sel = doc.notes.some((n) => n.id === at.sel && !n.deletedAt) ? at.sel : null
  return { view: ok ? v : notesView, sel }
}
const at = startAt(startDoc), startUi = read<Ui>(UI_KEY, { theme: 'system', sidebar: true })

let state: State = {
  doc: startDoc,
  ui: startUi,
  view: startUi.off?.includes(at.view.kind as Tool) ? notesView : at.view,
  sel: at.sel,
  q: '',
  toast: null,
  update: null,
  app: null,
  auth: null,
  sync: 'idle',
}
const listeners = new Set<() => void>()
let saveTimer = 0

function set(next: Partial<State>) {
  const prevDoc = state.doc, prev = state
  const docChanged = next.doc && next.doc !== state.doc
  const uiChanged = next.ui && next.ui !== state.ui
  state = { ...state, ...next }
  if (uiChanged) try { localStorage.setItem(UI_KEY, JSON.stringify(state.ui)) } catch { /* private window: lives for the session */ }
  if ((next.view && next.view !== prev.view) || ('sel' in next && next.sel !== prev.sel)) {
    try { localStorage.setItem(AT_KEY, JSON.stringify({ view: state.view, sel: state.sel })) } catch { /* as above */ }
  }
  // ponytail: whole-document write, debounced; per-note storage if the document grows past a few MB
  if (docChanged) { clearTimeout(saveTimer); saveTimer = window.setTimeout(save, 300) }
  listeners.forEach((l) => l())
  if (docChanged) docWatchers.forEach((w) => w(prevDoc, state.doc))
}
/** The document this window last read or wrote: with nothing new, a closing tab must not put its old copy over another tab's. */
let stored = state.doc
/** Whether the document on disk is this one. Not when storage is full: it is said once, and lives in memory. */
function save(): boolean {
  clearTimeout(saveTimer)
  if (stored === state.doc) return true
  const was = stored
  try { stored = state.doc; localStorage.setItem(DOC_KEY, JSON.stringify(state.doc)); full = false; return true } catch {
    stored = was
    if (!full) { full = true; toast('This browser has no room left for your notes. They still sync, but keep Stash open until they have.') }
    return false
  }
}
let full = false
/** Write the document now, skipping the debounce: sync calls this before it saves a bookmark that
 *  assumes the document on disk already holds what was pulled. */
export const flushDoc = save
addEventListener('beforeunload', save)
// WKWebView never runs beforeunload on ⌘Q; a window being hidden is the last moment that is sure to run
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') save() })

let uploads = 0
/** Before the Mac app restarts, which never runs beforeunload: open forms and sync write down what they hold, as they do
 *  then. False when that would still lose something: a picture on its way, or notes there is no room to store. */
export function leave(): boolean {
  if (uploads) return false
  dispatchEvent(new Event('beforeunload'))
  return save()
}

export const getState = () => state
/** For sync: set without the toast/undo machinery, and say whether the doc moved. */
export const patchState = (next: Partial<State>) => set(next)
/** For sync: hear about every change to the document, with what it was before. */
const docWatchers = new Set<(prev: Doc, next: Doc) => void>()
export const watchDoc = (f: (prev: Doc, next: Doc) => void) => { docWatchers.add(f); return () => docWatchers.delete(f) }
export const useStore = () => useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l) }, getState)

const now = () => Date.now()
const uid = () => Math.random().toString(36).slice(2, 10)
export const TODAY = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60_000).toISOString().slice(0, 10)

/* ---------- reading ---------- */

export const live = (d: Doc) => d.notes.filter((n) => !n.deletedAt)

export function inFolder(d: Doc, id: string) {
  const kids = new Set([id, ...d.folders.filter((f) => f.parent === id).map((f) => f.id)])
  return (n: Note) => !!n.folder && kids.has(n.folder)
}

/** In no folder, or in one deleted on another device: such a note belongs to the Inbox, not nowhere. */
export const homeless = (d: Doc) => (n: Note) => !n.folder || !d.folders.some((f) => f.id === n.folder)

export function visibleNotes(s: State): Note[] {
  const q = s.q.trim().toLowerCase()
  let list = live(s.doc)
  // a note the search names (title and folder) comes before one that only mentions it
  const ranks = new Map<Note, number>()
  const rank = (n: Note) => {
    if (!q || q.startsWith('#')) return 0
    let r = ranks.get(n)
    if (r === undefined) ranks.set(n, r = hits(q, n.body, n.folder ? folderPath(s.doc, n.folder) : ''))
    return r
  }
  // a search looks through every note, whatever folder or list it was typed over
  if (s.view.kind === 'notes' && s.view.folder && !q) list = list.filter(inFolder(s.doc, s.view.folder))
  if (s.view.kind === 'notes' && s.view.only && !q) list = list.filter((n) => !n.done && homeless(s.doc)(n))
  if (s.view.kind === 'notes' && s.view.tag && !q) list = list.filter((n) => factsOf(n).tags.includes(s.view.kind === 'notes' ? s.view.tag! : ''))
  if (q) list = q.startsWith('#') ? list.filter((n) => factsOf(n).tags.some((t) => fold(t).startsWith(fold(q.slice(1)))))
    : list.filter((n) => rank(n))
  return [...list].sort((a, b) => rank(b) - rank(a) || b.edited - a.edited)
}

const TASK = /^(\s*)- \[ \] (.*)$/
const DATE = /@(\d{4}-\d{2}-\d{2})/
/* What a note says about itself (its open tasks, tags, [[links]] and list preview), worked out once
   per version of the note. A note object only changes when the note does, so typing in one note
   re-reads that note alone instead of every note on every keystroke. */
export interface Facts { tasks: { line: number, text: string, due: string | null }[], /** ticked checkboxes */ done: number, tags: string[], links: string[], preview: string, /** for search */ lower: string, /** checkboxes and bullets with a date */ dated: { line: number, text: string, due: string | null }[] }
const facts = new WeakMap<Note, Facts>()
export function factsOf(n: Note): Facts {
  let f = facts.get(n)
  if (f) return f
  const tasks: Facts['tasks'] = []
  let done = 0
  const lines = n.body.split('\n')
  lines.forEach((line, i) => {
    if (/^\s*- \[[xX]\] /.test(line)) done++
    const m = line.match(TASK)
    if (!m) return
    const dm = m[2].match(DATE)
    tasks.push({ line: i, text: m[2].replace(DATE, '').trim(), due: dm ? dm[1] : null })
  })
  const first = lines.slice(1).find((x) => x.trim() && !/^#+ /.test(x) && !/^!\[/.test(x.trim()) && !/^(#[\p{L}\p{N}_-]+\s*)+$/u.test(x.trim()))
  f = {
    tasks,
    done,
    tags: tagsOf(n.body),
    links: [...n.body.matchAll(/\[\[([^\]]+)\]\]/g)].map((m) => m[1].toLowerCase()),
    lower: n.body.toLowerCase(),
    dated: tasksIn(n.body).filter((t) => t.due),
    preview: first ? plain(first) : '',
  }
  facts.set(n, f)
  return f
}

export function bucket(due: string | null, today = TODAY()): 'over' | 'today' | 'week' | 'later' | 'none' {
  if (!due) return 'none'
  if (due < today) return 'over'
  if (due === today) return 'today'
  return due <= weekEnd(today) ? 'week' : 'later'
}
/** The Sunday that ends today's week, worked out once per day rather than once per task. */
let weekFor = '', weekEndIs = ''
function weekEnd(today: string) {
  if (today !== weekFor) {
    const end = new Date(today + 'T12:00:00')
    end.setDate(end.getDate() + ((7 - end.getDay()) % 7))
    weekFor = today; weekEndIs = end.toISOString().slice(0, 10)
  }
  return weekEndIs
}
/** Something late or due today: a line of a note, or with `line` null the note itself. */
export interface Due { note: Note, line: number | null, text: string, due: string }
/** The oldest first. Not from a note that is done or waiting on someone, as in Claude's Focus. */
export const dueNow = (d: Doc, today = TODAY()): Due[] => live(d).filter((n) => !n.done && !n.waiting).flatMap((note) => [
  ...(note.due ? [{ note, line: null, text: titleOf(note), due: note.due }] : []),
  ...factsOf(note).dated.map((t) => ({ note, line: t.line, text: plain(t.text), due: t.due! })),
  // a day that does not exist (@2025-99-99) is no date, and naming it would throw
]).filter((t) => t.due <= today && resolveDay(t.due)).sort((a, b) => a.due.localeCompare(b.due))
export const dayLabel = (iso: string, today = TODAY()) => {
  if (iso === today) return 'Today'
  const t = new Date(today + 'T12:00:00'); t.setDate(t.getDate() + 1)
  if (iso === t.toISOString().slice(0, 10)) return 'Tomorrow'
  return new Intl.DateTimeFormat(undefined, { weekday: 'short', month: 'short', day: 'numeric' }).format(new Date(iso + 'T12:00:00'))
}

/* ---------- writing ---------- */

const withNote = (id: string, f: (n: Note) => Note) =>
  set({ doc: { ...state.doc, notes: state.doc.notes.map((n) => (n.id === id ? f(n) : n)) } })

/** For a change to what notes and folders are called or where they are: the [[links]] go along. */
type Bodies = Map<string, [before: string, after: string]>
/** Returns the notes whose links it changed. Its undo hands them back as `undo`: two notes may have shared a path
 *  meanwhile, and then a link's text no longer says which of them it was on. */
function setPlaces(doc: Doc, next: Partial<State> = {}, undo?: Bodies): Bodies {
  const was = new Map(state.doc.notes.map((n) => [n.id, n.body]))
  const placed = followLinks(state.doc, doc), changed: Bodies = new Map()
  placed.notes.forEach((n, i) => { if (n !== doc.notes[i]) changed.set(n.id, [doc.notes[i].body, n.body]) })
  const back = (n: Note) => { const u = undo?.get(n.id); return u && was.get(n.id) === u[1] ? { ...n, body: u[0] } : n }
  set({ ...next, doc: undo?.size ? { ...placed, notes: placed.notes.map(back) } : placed })
  return changed
}
const placeNote = (id: string, folder: string | null, edited?: number, undo?: Bodies) =>
  setPlaces({ ...state.doc, notes: state.doc.notes.map((n) => (n.id === id ? { ...n, folder, ...(edited && { edited }) } : n)) }, {}, undo)

export const setUi = (p: Partial<Ui>) => set({ ui: { ...state.ui, ...p } })
/** To the search field: at the top of the sidebar, or in the top bar when that is closed. */
export const toSearch = () => { const s = document.querySelector<HTMLInputElement>('.search input'); s?.focus(); s?.select() }
/** The canvas a search was typed over, to go back to when it is cleared with nothing opened. */
let searchedFrom: View | null = null
export const setView = (view: View) => {
  searchedFrom = null
  const s = { ...state, view, q: '' }
  set({ view, q: '', sel: view.kind === 'notes' ? (visibleNotes(s)[0]?.id ?? null) : state.sel })
}
export const setQuery = (q: string) => {
  // the clipboard filters by the same field, and stays the clipboard while it does
  if (state.view.kind === 'clips') { set({ q }); return }
  if (state.view.kind === 'board' && q) searchedFrom = state.view
  else if (!q && searchedFrom) { setView(searchedFrom); return }
  const list = visibleNotes({ ...state, q, view: state.view.kind === 'notes' ? state.view : notesView })
  set({ q, view: state.view.kind === 'notes' ? state.view : notesView, sel: list[0]?.id ?? state.sel })
}
/** Opens a note: from another page, in its folder's list, or the Inbox's. */
export const select = (id: string | null) => {
  searchedFrom = null
  const folder = state.doc.notes.find((n) => n.id === id)?.folder ?? null
  set({ sel: id, view: state.view.kind === 'notes' ? state.view : folder ? { kind: 'notes', folder, tag: null } : notesView })
}

export function create(title: string, folder: string | null = state.view.kind === 'notes' ? state.view.folder : null, text = '') {
  const n: Note = { id: uid(), body: `# ${title.trim()}\n\n${text}`, folder, due: null, created: now(), edited: now() }
  setPlaces({ ...state.doc, notes: [n, ...state.doc.notes] }, { sel: n.id, q: '', view: state.view.kind === 'notes' ? state.view : notesView })
  return n.id
}
/** A note in the Inbox from outside the page (the menu bar): what is open here stays as it is. */
export function jot(title: string) {
  if (state.auth === false || !title.trim()) return false
  const id = uid()
  setPlaces({ ...state.doc, notes: [{ id, body: `# ${title.trim()}\n\n`, folder: null, due: null, created: now(), edited: now() }, ...state.doc.notes] })
  // written down now, sync's mark too: the window may be closed, and ⌘Q then tells the page nothing
  dispatchEvent(new Event('beforeunload'))
  if (save()) return true
  setPlaces({ ...state.doc, notes: state.doc.notes.filter((n) => n.id !== id) })   // no room: the field there keeps it, so it is not here twice
  return false
}
export const setBody = (id: string, body: string) => withNote(id, (n) => (n.body === body ? n : { ...n, body, edited: now() }))
/** The note a folder keeps its tasks in: the one named todo. */
export const isTodo = (n: Note) => titleOf(n).toLowerCase() === 'todo'
/** What is left to do in a note: every point of a todo, else its checkboxes and dated points. */
export const openIn = (n: Note) => (isTodo(n) ? pointsIn(n.body) : tasksIn(n.body).length)
/** Lines for a note's own list, from the sidebar's "Add to todo". */
export function addTo(id: string, text: string) {
  const n = state.doc.notes.find((x) => x.id === id)
  if (!n) return
  const body = addLines(n.body, text)
  setBody(id, body)
  toast(`Added to ${pathOf(state.doc, n)}`, undoBodies(new Map([[id, [n.body, body]]])))
}
/** Lines already cut out of `from` (whose body was `was`) put into `to`. Undo is both notes or neither. */
export function moveLines(from: string, was: string, to: string, text: string) {
  const get = (id: string) => state.doc.notes.find((x) => x.id === id)
  const n = get(to), left = get(from)?.body
  if (!n || left === undefined) return
  const before = n.body, body = takeLines(before, text)
  setBody(to, body)
  toast(`Moved to ${pathOf(state.doc, n)}`, () => {
    if (get(from)?.body !== left || get(to)?.body !== body) { toast('Changed since then, so it stays where it is'); return }
    undoBodies(new Map([[from, [was, left]], [to, [before, body]]]))()
  })
}
export const setTitle = (id: string, title: string) => withNote(id, (n) => {
  const rest = n.body.includes('\n') ? n.body.slice(n.body.indexOf('\n')) : '\n\n'
  return { ...n, body: '# ' + title + rest, edited: now() }
})
export const setDue = (id: string, due: string | null) => withNote(id, (n) => ({ ...n, due, edited: now() }))
/** A folder's notes in order: its todo and ideas, then the rest by title. */
export const byPlace = (a: Note, b: Note) => {
  const at = (n: Note) => { const i = ['todo', 'ideas'].indexOf(titleOf(n).toLowerCase()); return i < 0 ? 2 : i }
  return at(a) - at(b) || titleOf(a).localeCompare(titleOf(b))
}

/* ---------- a folder's canvas (board.tsx) ---------- */

export const boardOf = (s: Pick<State, 'doc' | 'ui'>, folder: string | null) => (folder ? s.doc.folders.find((f) => f.id === folder)?.board : s.ui.inbox) ?? undefined
/** Where the cards of a canvas lie now, notes and the folders inside; null lets them find their own places again. A note that went elsewhere keeps its
 *  place here for Undo, one that is gone for good does not. */
export function setBoard(folder: string | null, at: NonNullable<Folder['board']> | null) {
  const ids = new Set([...state.doc.notes, ...state.doc.folders].map((x) => x.id))
  const board = at && Object.fromEntries(Object.entries({ ...boardOf(state, folder), ...at }).filter(([id]) => ids.has(id)))
  if (!folder) setUi({ inbox: board })
  else set({ doc: { ...state.doc, folders: state.doc.folders.map((f) => (f.id === folder ? { ...f, board } : f)) } })
}
/** Which point of a list is meant, when the note may have changed since it was drawn. */
const pointAt = (body: string, i: number, text: string) => { const l = pointList(body); return l[i]?.text === text ? i : l.findIndex((p) => p.text === text) }
/** A point is done: a bullet leaves its list, with what is under it; a checkbox is ticked. */
export function finishPoint(id: string, i: number, text: string) {
  const was = state.doc.notes.find((n) => n.id === id)?.body ?? '', at = pointAt(was, i, text)
  if (at < 0) return
  const p = pointList(was)[at]
  const body = p.box ? was.split('\n').map((l, j) => (j === p.line ? l.replace('[ ]', '[x]') : l)).join('\n') : cutPoint(was, at).body
  setBody(id, body)
  toast(p.box ? 'Ticked' : 'Done, taken off the list', undoBodies(new Map([[id, [was, body]]])))
}
/** A point to another place in its list (`to` counts without it), or into another note's. */
export function movePoint(from: string, i: number, text: string, into: string, to: number) {
  const get = (id: string) => state.doc.notes.find((n) => n.id === id)
  const a = get(from), b = get(into), at = a ? pointAt(a.body, i, text) : -1
  if (!a || !b || at < 0 || (a === b && at === to)) return
  const cut = cutPoint(a.body, at)
  if (a === b) { setBody(from, putPoint(cut.body, cut.text, to)); return }
  const body = putPoint(b.body, cut.text, to), edited = now()
  set({ doc: { ...state.doc, notes: state.doc.notes.map((n) => (n === a ? { ...n, body: cut.body, edited } : n === b ? { ...n, body, edited } : n)) } })
  toast(`Moved to ${titleOf(b) || 'Untitled'}`, () => {
    // both or neither, or the point would be in two notes, or in none
    if (get(from)?.body !== cut.body || get(into)?.body !== body) { toast('Changed since then, so it stays where it is'); return }
    undoBodies(new Map([[from, [a.body, cut.body]], [into, [b.body, body]]]))()
  })
}
/** Another day for what is on the Due page, with Undo. */
export function moveDue({ note, line, due }: Due, to: string) {
  const said = `Moved to ${dayLabel(to)}`
  if (line === null) {
    setDue(note.id, to)
    toast(said, () => {
      if (state.doc.notes.find((n) => n.id === note.id)?.due !== to) { toast('Changed since then, so not undone.'); return }
      setDue(note.id, due); closeToast()
    })
    return
  }
  const body = note.body.split('\n').map((l, i) => (i === line ? withDue(l, to) : l)).join('\n')
  setBody(note.id, body)
  toast(said, undoBodies(new Map([[note.id, [note.body, body]]])))
}
export const setDone = (id: string, on: boolean) => withNote(id, ({ done: _, ...n }) => ({ ...n, ...(on && { done: now() }), edited: now() }))

export function toast(text: string, undo?: () => void, opts: { label?: string, stay?: boolean, /** gone after five seconds, pointed at or not */ strict?: boolean } = {}) {
  const id = Math.max(now(), (state.toast?.id ?? 0) + 1)
  set({ toast: { id, text, undo, ...opts } })
}

/* ---------- updates: is the server serving a newer build than the one running? ---------- */

/** main.tsx swaps this for the service worker's own update, which lets the new build in first */
export const reloadHook = { fn: () => location.reload() }
export const reload = () => reloadHook.fn()
/** mac.ts: is a newer Mac app on its way, or waiting? Its restart brings the new page too, so that is the one thing asked for. */
export const appHook = { coming: async () => false }
export const setApp = (app: MacUpdate) => set({ app })
let lastCheck = 0
export async function checkUpdate(force = false) {
  if (!force && (document.visibilityState !== 'visible' || Date.now() - lastCheck < 60_000)) return
  lastCheck = Date.now()
  try {
    // version.json is written by the build and never precached: a real answer or none at all
    const r = await fetch('/version.json', { cache: 'no-store' })
    if (!r.ok) return
    const { build } = await r.json() as { build: string }
    const next = build === __BUILD__ ? 'current' : await appHook.coming() ? 'app' : 'new'
    if (next === 'new' && state.update !== 'new') toast('A new version of Stash is ready', reload, { label: 'Reload', stay: true })
    set({ update: next })
  } catch { /* offline: ask again later */ }
}
// on opening, every quarter hour, and on coming back to the window (a Dock app fires focus, not visibility)
setTimeout(checkUpdate, 2000)
setInterval(checkUpdate, 15 * 60_000)
addEventListener('focus', () => void checkUpdate())
document.addEventListener('visibilitychange', () => void checkUpdate())
export const closeToast = () => set({ toast: null })

export function move(id: string, folder: string | null) {
  const was = state.doc.notes.find((n) => n.id === id)?.folder ?? null
  if (was === folder) return
  const links = placeNote(id, folder, now())
  toast('Moved to ' + folderPath(state.doc, folder), () => { placeNote(id, was, undefined, links); closeToast() })
}
/** A copy beside it, titled "… copy", opened. */
export function duplicate(id: string) {
  const n = state.doc.notes.find((x) => x.id === id)
  if (!n) return
  const t = titleOf(n)
  const c: Note = { ...n, id: uid(), body: `# ${t || 'Untitled'} copy` + (n.body.includes('\n') ? n.body.slice(n.body.indexOf('\n')) : '\n\n'), created: now(), edited: now() }
  setPlaces({ ...state.doc, notes: [c, ...state.doc.notes] }, { sel: c.id })
}
export function remove(id: string) {
  const n = state.doc.notes.find((x) => x.id === id)
  if (!n) return
  const list = visibleNotes(state).filter((x) => x.id !== id)
  withNote(id, (x) => ({ ...x, deletedAt: now() }))
  set({ sel: list[0]?.id ?? null })
  toast(`Deleted “${titleOf(n) || 'Untitled'}”`, () => { withNote(id, (x) => { const { deletedAt: _, ...rest } = x; return rest }); set({ sel: id }); closeToast() })
}
/* Put back what an edit to other notes changed, each note only if nobody touched it since. */
export const undoBodies = (was: Map<string, [before: string, after: string]>) => () => {
  let n_ = 0
  set({ doc: { ...state.doc, notes: state.doc.notes.map((n) => { const w = was.get(n.id); return w && n.body === w[1] ? (n_++, { ...n, body: w[0] }) : n }) } })
  // never a click that looks like it worked and did not
  if (n_) closeToast(); else toast('Changed since then, so not undone. Older versions are in History.')
}

/** A note renamed from `from` to `to`: the links to it follow. So do links to another note that already
 *  had the new title: those get its path. */
export function relinkAll(id: string, from: string, to: string) {
  if (!to || from.toLowerCase() === to.toLowerCase()) return
  const old = state.doc.notes
  const doc = followLinks({ ...state.doc, notes: old.map((n) => (n.id === id ? { ...n, body: '# ' + from } : n)) }, state.doc)
  const was = new Map(doc.notes.flatMap((n, i): [string, [string, string]][] => (n === old[i] ? [] : [[n.id, [old[i].body, n.body]]])))
  if (!was.size) return
  set({ doc })
  toast(`Updated links in ${was.size} note${was.size > 1 ? 's' : ''}`, undoBodies(was))
}

/** Turn the first plain mention of `to` in a note into a [[link]], keeping its words as they are unless
 *  another note has that title too: then the link is its path. */
export function linkMention(id: string, to: Note) {
  const title = titleOf(to), ref = linker(state.doc).ref(to)
  const n = state.doc.notes.find((x) => x.id === id)
  const m = n && mentionIn(n.body, title)
  if (!n || !m) return
  const body = n.body.slice(0, m.at) + '[[' + (ref === title ? n.body.slice(m.at, m.at + m.len) : ref) + ']]' + n.body.slice(m.at + m.len)
  withNote(id, (x) => ({ ...x, body }))
  toast(`Linked in “${titleOf(n) || 'Untitled'}”`, undoBodies(new Map([[id, [n.body, body]]])))
}
/** Out of the trash. A link that named another note by the title they share stays on that one. */
export const restore = (id: string) => setPlaces({ ...state.doc, notes: state.doc.notes.map((x) => { if (x.id !== id) return x; const { deletedAt: _, ...rest } = x; return rest }) })

export function addTag(id: string, raw: string) {
  const tag = raw.trim().replace(/^#/, '').toLowerCase().replace(/[^\p{L}\p{N}_-]/gu, '')
  const n = state.doc.notes.find((x) => x.id === id)
  if (!tag || !n || tagsOf(n.body).includes(tag)) return
  const body = n.body.replace(/\s*$/, '')
  const last = body.split('\n').pop() ?? ''
  setBody(id, /^(#[\p{L}\p{N}_-]+\s*)+$/u.test(last) ? `${body} #${tag}\n` : `${body}\n\n#${tag}\n`)
}
export function removeTag(id: string, tag: string) {
  const n = state.doc.notes.find((x) => x.id === id)
  if (!n) return
  const re = new RegExp(`[ \\t]?#${tag.replace(/[-]/g, '\\-')}(?![\\p{L}\\p{N}_-])`, 'iu')
  setBody(id, n.body.replace(re, '').replace(/\n\n\n+/g, '\n\n'))
}

/** What a backup file holds, a Stash 7 one converted. Null when it is no backup or has no notes: put in
 *  place of what is here, that would delete every note on every device. */
export function readBackup(text: string): Doc | null {
  try {
    const d = JSON.parse(text) as Partial<Doc>
    const doc: Doc = d.v === 2 ? { ...empty, ...d } as Doc : migrate(d)
    return Array.isArray(doc.notes) && live(doc).length && doc.notes.every((n) => typeof n.id === 'string' && typeof n.body === 'string')
      && Array.isArray(doc.folders) && Array.isArray(doc.subs) ? doc : null
  } catch { return null }
}
/** Put a backup in place of everything here. Returns its undo, which puts back only what the import changed and
 *  nothing has touched since: a note that came in from elsewhere meanwhile stays as it is. */
export function importDoc(doc: Doc): () => void {
  const was = state.doc
  set({ doc, sel: null })
  toast(save() ? `Imported ${live(doc).length} notes` : 'Imported, but this browser has no room to keep it. Leave Stash open until it has synced.', undefined, { stay: true })
  return () => { set({ doc: unimport(was, doc, state.doc) }); save(); toast('Import undone') }
}

/* ---------- folders ---------- */

/** A new folder, last in `parent` or right after one of the folders in it; they are numbered afresh, so the place syncs. */
export function addFolder(name: string, parent: string | null = null, after?: string) {
  const fs = state.doc.folders, f: Folder = { id: uid(), name, parent, color: null }, sibs = foldersIn(fs, parent)
  const i = sibs.findIndex((x) => x.id === after)
  sibs.splice(i < 0 ? sibs.length : i + 1, 0, f)
  const order = new Map(sibs.map((x, n) => [x.id, n]))
  set({ doc: { ...state.doc, folders: [...fs, f].map((x) => (order.has(x.id) && x.order !== order.get(x.id) ? { ...x, order: order.get(x.id) } : x)) } })
  return f.id
}
/** Which of the eight a folder shows, or null. `color: null` takes the parent's, `'none'` is no
 *  colour even under a coloured parent (nearestColor reads it as none). */
export function folderColorKey(d: Doc, id: string | null): string | null {
  const f = id ? d.folders.find((x) => x.id === id) : undefined
  return (f && nearestColor(f.color ?? (f.parent ? d.folders.find((x) => x.id === f.parent)?.color ?? null : null))) || null
}
export const folderColor = (d: Doc, id: string | null) => { const c = folderColorKey(d, id); return c ? `var(--f-${c})` : undefined }
/** Siblings in the sidebar's order: by `order`, else the order they were made in. */
export const sortFolders = (fs: Folder[]) =>
  fs.map((f, i) => [f, f.order ?? i] as const).sort((a, b) => a[1] - b[1]).map(([f]) => f)
/** The folder one is in. None too when that is gone: one device can delete a heading while another moves a folder into it. */
export const upOf = (fs: Folder[], f: Folder) => (f.parent && fs.some((x) => x.id === f.parent) ? f.parent : null)
/** The folders in one, or with `null` those at the top, in their order. */
export const foldersIn = (fs: Folder[], parent: string | null) => sortFolders(fs.filter((f) => upOf(fs, f) === parent))
/** Puts a dragged folder just before or after another, under that one's parent, or last `'in'` it, and numbers
 *  that parent's folders afresh so the order syncs. Folders stay one level deep. */
export function placeFolder(id: string, target: string, after: boolean | 'in') {
  const fs = state.doc.folders
  const me = fs.find((f) => f.id === id), t = fs.find((f) => f.id === target)
  if (!me || !t || id === target) return
  const parent = after === 'in' ? t.id : upOf(fs, t)
  if (parent && fs.some((f) => f.parent === id)) return
  const sibs = foldersIn(fs, parent).filter((f) => f.id !== id)
  sibs.splice(after === 'in' ? sibs.length : sibs.findIndex((f) => f.id === target) + (after ? 1 : 0), 0, me)
  const order = new Map(sibs.map((f, i) => [f.id, i])), was = upOf(fs, me)
  const links = setPlaces({ ...state.doc, folders: fs.map((f) => (order.has(f.id) ? { ...f, parent, order: order.get(f.id) } : f)) })
  // a new order is seen; into another folder is a bigger step, also from its menu
  if (was !== parent) toast(`Moved ${me.name} ${parent ? 'into ' + fs.find((f) => f.id === parent)?.name : 'out of ' + fs.find((f) => f.id === was)?.name}`, () => {
    setPlaces({ ...state.doc, folders: state.doc.folders.map((f) => (f.id === id ? { ...f, parent: was && state.doc.folders.some((x) => x.id === was) ? was : null, order: me.order } : f)) }, {}, links)
    closeToast()
  })
}
export const setFolderColor = (id: string, color: string | null) =>
  set({ doc: { ...state.doc, folders: state.doc.folders.map((f) => (f.id === id ? { ...f, color } : f)) } })
export const renameFolder = (id: string, name: string) => {
  const n = name.trim()
  if (n) setPlaces({ ...state.doc, folders: state.doc.folders.map((f) => (f.id === id ? { ...f, name: n } : f)) })
}
/** Its notes go to No folder and its sub-folders move up a level; Undo puts all of it back. */
export function removeFolder(id: string) {
  const before = state.doc
  const f = before.folders.find((x) => x.id === id)
  if (!f) return
  const links = setPlaces({
    ...before,
    folders: before.folders.filter((x) => x.id !== id).map((x) => (x.parent === id ? { ...x, parent: null } : x)),
    notes: before.notes.map((n) => (n.folder === id ? { ...n, folder: null, edited: now() } : n)),
  }, { view: state.view.kind === 'notes' && state.view.folder === id ? notesView : state.view })
  toast(`Deleted folder “${f.name}”`, () => {
    // put back exactly the folders and placements that were taken, leave everything else as it is now
    const d = state.doc
    const moved = new Set(before.notes.filter((n) => n.folder === id).map((n) => n.id))
    setPlaces({
      ...d,
      folders: [...d.folders.map((x) => (before.folders.find((b) => b.id === x.id)?.parent === id ? { ...x, parent: id } : x)), f],
      notes: d.notes.map((n) => (moved.has(n.id) && n.folder === null ? { ...n, folder: id } : n)),
    }, {}, links)
    closeToast()
  })
}

/* ---------- subscriptions ---------- */

export type Sub = Doc['subs'][number]
export function addSub(x: Omit<Sub, 'id'>): Sub {
  const s: Sub = { id: uid(), ...x }
  set({ doc: { ...state.doc, subs: [...state.doc.subs, s] } })
  return s
}
export const updateSub = (id: string, p: Partial<Sub>) =>
  set({ doc: { ...state.doc, subs: state.doc.subs.map((s) => (s.id === id ? { ...s, ...p, ...(p.cost !== undefined && p.cost !== s.cost && s.cost > 0 ? { was: s.cost } : {}) } : s)) } })
export function removeSub(id: string) {
  const s = state.doc.subs.find((x) => x.id === id)
  if (!s) return
  set({ doc: { ...state.doc, subs: state.doc.subs.filter((x) => x.id !== id) } })
  if (s.name) toast(`Deleted “${s.name}”`, () => { set({ doc: { ...state.doc, subs: [...state.doc.subs, s] } }); closeToast() })
}

/* ---------- the trash empties itself ---------- */

/** Notes deleted more than TRASH_DAYS ago leave for good; sync sends their removal. */
export function sweepTrash(days = 14) {
  const cut = now() - days * 864e5
  if (!state.doc.notes.some((n) => n.deletedAt && n.deletedAt < cut)) return
  set({ doc: { ...state.doc, notes: state.doc.notes.filter((n) => !(n.deletedAt && n.deletedAt < cut)) } })
}
/** Delete now, from the trash: not undoable, and it says so. */
export const purge = (...ids: string[]) => { const gone = new Set(ids); set({ doc: { ...state.doc, notes: state.doc.notes.filter((n) => !gone.has(n.id)) } }) }

/* ---------- pictures ---------- */

/** Up to the server's own blob store; the note keeps `![](/api/blob/<id>)`. */
export async function uploadPicture(file: Blob): Promise<string> {
  uploads++
  // counted until the note has its line: that is written right after this returns
  const done = () => setTimeout(() => { uploads-- }, 1000)
  const r = await fetch('/api/blob', { method: 'POST', credentials: 'same-origin', body: file }).finally(done)
  const j = await r.json().catch(() => ({})) as { id?: string, error?: string }
  if (!r.ok || !j.id) throw new Error(j.error ?? 'upload failed')
  return `/api/blob/${j.id}`
}

/** How long ago, in a word or two. */
export const ago = (t: number) => {
  const m = Math.round((Date.now() - t) / 60_000)
  if (m < 1) return 'Just now'
  if (m < 60) return `${m} min ago`
  if (m < 60 * 24) return `${Math.round(m / 60)}h ago`
  const d = new Date(t)
  const y = new Date(); y.setDate(y.getDate() - 1)
  if (d.toDateString() === y.toDateString()) return 'Yesterday'
  if (Date.now() - t < 6 * 864e5) return d.toLocaleDateString(undefined, { weekday: 'short' })
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: d.getFullYear() === y.getFullYear() ? undefined : 'numeric' })
}
