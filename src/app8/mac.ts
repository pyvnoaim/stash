/**
 * The page's half of the Mac app (macos/Stash.swift) for Stash 8: the window's light or dark, the
 * width of the strip over the sidebar that drags the window, and the menu keys the app catches
 * before the page sees them. In a browser none of it exists and startMac does nothing.
 */
import type { Session, Used } from '../lib/agents.ts'
import type { Kept } from '../lib/writing.ts'
import { jot, appHook, checkUpdate, getState, leave, setApp, setUi, setView, toast, type MacUpdate, type Tool } from './store.ts'

export type WritingMode = 'on' | 'quiet' | 'off'
type Op = { op: 'relaunch' } | { op: 'update', check?: boolean } | { op: 'hide' } | { op: 'theme', dark: boolean | null } | { op: 'chrome', sidebar: number, free: number[][] }
  | { op: 'clips' } | { op: 'copyClip', id: string } | { op: 'pasteTo' } | { op: 'leftClips' } | { op: 'removing', ids: string[] } | { op: 'pasteClip', id: string } | { op: 'removeClip', id: string } | { op: 'clearClips' }
  | { op: 'pinClip', id: string, on: boolean } | { op: 'clipImage', id: string } | { op: 'appIcon', bundle: string } | { op: 'writing' }
  | { op: 'writingMode', mode?: WritingMode } | { op: 'neverWriting', ids: string[] } | { op: 'noteText', id: string, text: string, n: number, typed: boolean } | { op: 'noteLeft' }
  | { op: 'noteDrop', from: string, to: string, never: boolean } | { op: 'nevers' } | { op: 'again', what: string } | { op: 'writingAuto' } | { op: 'sessions' } | { op: 'spent' } | { op: 'jump', id: string } | { op: 'notify', needs?: boolean, done?: number, sound?: boolean } | { op: 'login' | 'menuBar', on?: boolean }
const handler = (window as { webkit?: { messageHandlers?: { stash?: { postMessage(m: Op): Promise<unknown> } } } }).webkit?.messageHandlers?.stash
export const mac = !!handler
const native = (m: Op) => void handler?.postMessage(m).catch(() => {})

/* ---------- updates of the app itself (Stash.swift, updates) ---------- */
/** Everything written down, and a note for the next start: the app would open the old page from its offline copy, and
 *  that would ask for a reload right after the restart. main.tsx looks once and fetches the new one. */
export const RESTARTED = 'stash8.restarted'
const leaving = () => {
  if (!leave()) return false
  try { localStorage.setItem(RESTARTED, '1') } catch { /* full: then Reload is offered */ }
  return true
}
export const restartApp = () => {
  if (leaving()) native({ op: 'relaunch' })
  else toast('Something here is not saved yet. Try again in a moment.')
}
/** Asks the app how its updates stand, with `check` after it has asked the site. Asked on every load too: an update
 *  can be done before the page is there to be told. An app from before this answers nothing (null). */
export async function askApp(check = false): Promise<MacUpdate | null> {
  if (!handler) return null
  let app: MacUpdate | null = null
  try { app = JSON.parse(String(await handler.postMessage({ op: 'update', check }))) } catch { /* an older app */ }
  if (app) setApp(app)
  return app
}
const offer = (v: string) => toast(`Stash ${v} is ready`, restartApp, { label: 'Restart', stay: true })

/* ---------- the clipboard: kept by the app, on this Mac only (Stash.swift, Clipboard) ---------- */
export interface Clip {
  id: string, kind: 'text' | 'link' | 'image' | 'file', text: string, app?: string | null, date: number, bundle?: string | null
  thumb?: string | null, image?: string | null, path?: string | null, paths?: string[] | null, pinned?: boolean | null, title?: string | null
  source?: string | null, rich?: string[] | null, secret?: boolean | null, cut?: boolean | null
}
/** Pictures come straight off disk through the Mac app's own scheme (Stash.swift, Clipboard.Files). */
export const thumbUrl = (c: Clip) => (c.thumb ? 'stash-clip://thumb/' + c.thumb : null)
export const imageUrl = (c: Clip) => (c.image ? 'stash-clip://image/' + c.image : null)
/** One change, as the app reports it: added, updated, removed, or {} for "read the whole list again". */
export type ClipChange = { added?: Clip, updated?: Clip, removed?: string }
export function applyClip(list: Clip[], ch: ClipChange): Clip[] | null {
  if (ch.added) return [ch.added, ...list.filter((c) => c.id !== ch.added!.id)]
  if (ch.updated) return list.map((c) => (c.id === ch.updated!.id ? ch.updated! : c))
  if (ch.removed) return list.filter((c) => c.id !== ch.removed)
  return null
}
export const readClips = async (): Promise<Clip[]> => {
  if (!handler) return []
  try { return JSON.parse(String(await handler.postMessage({ op: 'clips' }))) } catch { return [] }
}
export const copyClip = (id: string) => handler?.postMessage({ op: 'copyClip', id }).catch(() => false)
/** The app ⌥⌘V was pressed in, which a paste goes to; '' when there is none (or the app is an older one). */
export const pasteTo = async () => (handler ? String(await handler.postMessage({ op: 'pasteTo' }).catch(() => '') || '') : '')
/** 'pasted', 'copied' when it could only be copied, '' when not even that. */
export const pasteClip = async (id: string) => (handler ? String(await handler.postMessage({ op: 'pasteClip', id }).catch(() => '') || '') : '')
/** Clipboard was left: opened again from the sidebar, it only copies. */
export const leftClips = () => native({ op: 'leftClips' })
/* Removed ones wait as long as their message with Undo stands; the app lets go of them only then, or when
   the page goes or the app quits, which is why it is told which ones wait. */
export const removing = new Map<string, number>()
const waiting = () => native({ op: 'removing', ids: [...removing.keys()] })
const gone = (id: string) => { if (removing.has(id)) void handler?.postMessage({ op: 'removeClip', id }).catch(() => {}).then(() => { removing.delete(id); waiting() }) }
addEventListener('pagehide', () => { for (const id of removing.keys()) gone(id) })
export const removeClip = (id: string) => { removing.set(id, window.setTimeout(() => gone(id), 5000)); waiting() }
export const keepClip = (id: string) => { clearTimeout(removing.get(id)); removing.delete(id); waiting() }
export const clearClips = () => handler?.postMessage({ op: 'clearClips' }).catch(() => {})
export const pinClip = (id: string, on: boolean) => handler?.postMessage({ op: 'pinClip', id, on }).catch(() => {})
export const clipImage = async (id: string) => (handler ? String(await handler.postMessage({ op: 'clipImage', id }).catch(() => '')) || null : null)
const icons = new Map<string, Promise<string | null>>()
/** An app's icon, asked of the Mac app once per app and remembered. */
export const appIcon = (bundle: string) => {
  if (!icons.has(bundle)) icons.set(bundle, handler ? handler.postMessage({ op: 'appIcon', bundle }).then((x) => (x ? String(x) : null)).catch(() => null) : Promise.resolve(null))
  return icons.get(bundle)!
}
/** Told by the app each change, as it happens. */
export const onClips = (f: (ch: ClipChange) => void) => {
  const on = (e: Event) => { try { f(JSON.parse(String((e as CustomEvent).detail || '{}'))) } catch { f({}) } }
  addEventListener('stash:clips', on)
  return () => removeEventListener('stash:clips', on)
}

/* ---------- writing: the fixes kept with Replace, on this Mac only (Stash.swift, Writing) ---------- */
export const readWriting = async (): Promise<Kept[]> => {
  if (!handler) return []
  try { return JSON.parse(String(await handler.postMessage({ op: 'writing' }))) } catch { return [] }
}
/* A note's English, checked by the app while it is typed: the text goes there, the hints come back as `stash:hints`. */
export interface NoteHint { from: number, to: number, wrong: string, right: string, why: string, seen: number }
export const noteText = (id: string, text: string, n: number, typed: boolean) => native({ op: 'noteText', id, text, n, typed })
export const noteLeft = () => native({ op: 'noteLeft' })
export const noteDrop = (h: NoteHint, never: boolean) => native({ op: 'noteDrop', from: h.wrong, to: h.right, never })
/** What was called no mistake: words, and changes as "wrong→right". */
export const nevers = async () => (handler ? ((await handler.postMessage({ op: 'nevers' }).catch(() => [])) as string[]) : [])
export const flagAgain = async (what: string) => { await handler?.postMessage({ op: 'again', what }).catch(() => {}) }
/** Not a mistake: out of the list and practice, and not offered again. False with an app too old for it. */
export const neverWriting = async (ids: string[]) => (handler ? !!await handler.postMessage({ op: 'neverWriting', ids }).catch(() => false) : false)
/** How English is checked while typing; given `mode`, sets it first. */
export const writingMode = async (mode?: WritingMode): Promise<WritingMode> => {
  if (!handler) return 'off'
  try { return (await handler.postMessage({ op: 'writingMode', mode })) as WritingMode } catch {
    // an app from before 8.14: how it stands, unchanged. It updates itself within hours
    if (mode) toast('This needs the new Mac app. It installs itself, then asks for a restart.')
    try { return (await handler.postMessage({ op: 'writingAuto' })) === false ? 'off' : 'on' } catch { return 'on' }
  }
}
/** Told each time a fix is kept. */
export const onWriting = (f: () => void) => {
  addEventListener('stash:writing', f)
  return () => removeEventListener('stash:writing', f)
}

/* ---------- agents: the Claude Code sessions open on this Mac (Stash.swift, Sessions) ---------- */
/** 'old' from an app that does not know the question yet. */
export const readSessions = async (): Promise<Session[] | 'old'> => {
  if (!handler) return []
  try { return JSON.parse(String(await handler.postMessage({ op: 'sessions' }))) } catch { return 'old' }
}

/** The tokens of today and this week, of every session on this Mac; null from an app that does not count them yet. */
export const readSpent = async (): Promise<{ today: Used[], week: Used[] } | null> => {
  try { return JSON.parse(String(await handler?.postMessage({ op: 'spent' }))) } catch { return null }
}

/** Brings a session's window to the front. */
export const jumpTo = async (id: string) => {
  if (!await handler?.postMessage({ op: 'jump', id }).catch(() => false)) toast('Its window was not found')
}
/** What the Mac announces. `done`: after how many minutes of work, -1 for never; `denied`: macOS has them off for Stash;
 *  `asks`: with Allow and Deny on them, missing from an app that cannot yet. */
export type Notify = { needs: boolean, done: number, sound: boolean, denied: boolean, asks?: boolean }
/** How the notifications stand; given some of it, sets that first. */
export const notifying = async (set: Partial<Omit<Notify, 'denied'>> = {}): Promise<Notify | null> => {
  try { return JSON.parse(String(await handler?.postMessage({ op: 'notify', ...set }))) } catch { return null }
}

/** Whether Stash opens when you sign in to the Mac; given `on`, sets that first. `ask`: macOS wants it allowed in System
 *  Settings. null from an app that does not know it yet. */
export const atLogin = async (on?: boolean): Promise<'on' | 'off' | 'ask' | null> => {
  try { return ((await handler?.postMessage({ op: 'login', on })) ?? null) as 'on' | 'off' | 'ask' | null } catch { return null }
}

/** Whether the S stands in the menu bar; given `on`, sets that first. null from an app that cannot yet. */
export const menuBar = async (on?: boolean): Promise<boolean | null> => {
  try { return ((await handler?.postMessage({ op: 'menuBar', on })) ?? null) as boolean | null } catch { return null }
}

let switching: Promise<unknown> = Promise.resolve()
/** Switches a tool on or off on this device. Writing and Agents also work outside their page, in the Mac app: that
 *  stops with them, and comes back as it was. One after the other, or a quick second click would keep "off" as how it was. */
export const setTool = (tool: Tool, on: boolean) => (switching = switching.then(async () => {
  const off = () => getState().ui.off ?? [], show = () => setUi({ off: off().filter((t) => t !== tool) })
  if (on !== off().includes(tool)) return
  const was = getState().ui.was ?? {}
  if (on) {
    // the app is told first, so that the rows that come back read how it stands now. Not waited for: macOS may
    // be asking about notifications, and that can take as long as it likes
    if (mac && tool === 'writing' && was.writing) void writingMode(was.writing)
    const n = mac && tool === 'agents' ? was.agents : undefined
    if (n) void notifying({ needs: n.needs, done: n.done, ...(n.asks && { asks: true }) }).then((now) => { if (n.asks && !now?.asks) toast("Claude Code's settings could not be changed") })
    show()
    return
  }
  // how it stood is kept before anything changes: the app can restart in between
  const hide = (p: typeof was = {}) => setUi({ off: [...off(), tool], was: { ...was, ...p } })
  if (mac && tool === 'writing') {
    hide({ writing: await writingMode() })
    if (await writingMode('off') !== 'off') show()   // an old app, which writingMode has said
  } else if (mac && tool === 'agents') {
    const n = await notifying()
    if (n) hide({ agents: { needs: n.needs, done: n.done, asks: n.asks } })
    // the hook in Claude Code's settings is touched only if it was there
    const now = n && await notifying({ needs: false, done: -1, ...(n.asks && { asks: false }) })
    if (!now) { show(); toast('The Mac app did not answer, so Agents is still on.') }
    else if (now.asks) toast("Claude Code's settings could not be changed")
  } else hide()
}))

export function startMac(focusSearch: () => void) {
  if (!handler) return
  document.documentElement.classList.add('mac')
  let last = ''
  const report = () => {
    const s = getState()
    /* The app lays a native strip over the top-left corner that drags the window, and a native view
       takes every click before the page sees it: so the strip has to end where the first control in
       the bar starts (the sidebar button), measured rather than assumed, since the bar is narrower
       on a small window. */
    const button = document.querySelector('.top .brand .icon')
    const strip = button ? Math.max(0, Math.floor(button.getBoundingClientRect().left) - 2) : 0
    // under System the window is left to the Mac, so the page keeps hearing it flip
    // and the free stretches beside the controls, as [from, to]: right of the button up to a page that starts beside the bar, or both sides of the field, when it is there and not over the sidebar's rows
    const field = document.querySelector('.top .search')
    const at = field?.getBoundingClientRect(), f = at && at.top < 40 ? at : undefined, page = document.querySelector('.page')?.getBoundingClientRect()
    const from = button ? Math.ceil(button.getBoundingClientRect().right) + 2 : 0
    const free = !button ? [] : f ? [[from, Math.floor(f.left) - 4], [Math.ceil(f.right) + 4, innerWidth]] : [[from, page && page.top < 40 ? Math.max(from, Math.floor(page.left)) : innerWidth], [0, 0]]
    const key = s.ui.theme + '|' + strip + '|' + free
    if (key === last) return
    last = key
    native({ op: 'theme', dark: s.ui.theme === 'system' ? null : s.ui.theme === 'dark' })
    native({ op: 'chrome', sidebar: strip, free })
  }
  report()
  setInterval(report, 500) // ponytail: polled; a store subscription if this ever reports more than two values
  addEventListener('stash:menu', (e) => {
    const what = (e as CustomEvent).detail
    if (what === 'search' || what === 'palette') focusSearch()
    else if (what === 'clips-again' && getState().view.kind === 'clips') native({ op: 'hide' })
    else if (what === 'clips' || what === 'clips-again') { setView({ kind: 'clips' }); focusSearch() }
    else if (what === 'settings') setView({ kind: 'settings' })
    else if (what === 'new') dispatchEvent(new Event('stash:new'))
    else if (what === 'sidebar') setUi({ sidebar: !getState().ui.sidebar })
  })
  addEventListener('stash:updated', (e) => {
    const v = String((e as CustomEvent).detail)
    void askApp().then((app) => { if (!app) setApp({ version: '', ready: v }); offer(v) })
  })
  // asked by the app before it restarts by itself
  ;(window as { stashLeave?: () => boolean }).stashLeave = leaving
  // a line from the menu bar; false when it could not be kept, and then the field there keeps it
  ;(window as { stashJot?: (text: string) => boolean }).stashJot = jot
  appHook.coming = async () => {
    const app = await askApp(true)
    if (!app || app.ready) return !!app
    if (app.problem) return false
    // nothing yet can also mean that it is still downloading: the site says which version it hands out
    const r = await fetch('/mac.json', { cache: 'no-store' }).catch(() => null)
    const v = r?.ok ? ((await r.json()) as { version: string }).version : app.version
    return v.localeCompare(app.version, undefined, { numeric: true }) > 0
  }
  // it did not work out: then the page's own Reload is offered after all
  addEventListener('stash:update-failed', () => void askApp().then(() => checkUpdate(true)))
  void askApp().then((app) => { if (app?.ready) offer(app.ready) })
}
