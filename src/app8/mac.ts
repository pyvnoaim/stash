/**
 * The page's half of the Mac app (macos/Stash.swift) for Stash 8: the window's light or dark, the
 * width of the strip over the sidebar that drags the window, and the menu keys the app catches
 * before the page sees them. In a browser none of it exists and startMac does nothing.
 */
import { getState, setUi, setView, toast } from './store.ts'

type Op = { op: 'relaunch' } | { op: 'theme', dark: boolean | null } | { op: 'chrome', sidebar: number }
const handler = (window as { webkit?: { messageHandlers?: { stash?: { postMessage(m: Op): Promise<unknown> } } } }).webkit?.messageHandlers?.stash
export const mac = !!handler
const native = (m: Op) => void handler?.postMessage(m).catch(() => {})

export function startMac(focusSearch: () => void) {
  if (!handler) return
  document.documentElement.classList.add('mac')
  let last = ''
  const report = () => {
    const s = getState()
    // under System the window is left to the Mac, so the page keeps hearing it flip
    const key = s.ui.theme + s.ui.sidebar
    if (key === last) return
    last = key
    native({ op: 'theme', dark: s.ui.theme === 'system' ? null : s.ui.theme === 'dark' })
    native({ op: 'chrome', sidebar: s.ui.sidebar ? 220 : 68 })
  }
  report()
  setInterval(report, 500) // ponytail: polled; a store subscription if this ever reports more than two values
  addEventListener('stash:menu', (e) => {
    const what = (e as CustomEvent).detail
    if (what === 'search' || what === 'palette') focusSearch()
    else if (what === 'settings') setView({ kind: 'settings' })
    else if (what === 'sidebar') setUi({ sidebar: !getState().ui.sidebar })
  })
  addEventListener('stash:updated', (e) => toast(`Stash for Mac ${(e as CustomEvent).detail} is installed`, () => native({ op: 'relaunch' }), { label: 'Restart', stay: true }))
}
