import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
// the fonts ship with the app: offline works, and the server's style-src 'self' has nothing to block
import '@fontsource-variable/funnel-sans'
import '@fontsource-variable/archivo/wdth.css'
import './app.css'
import App from './app.tsx'
import { startSync } from './sync.ts'
import { registerSW } from 'virtual:pwa-register'
import { checkUpdate, reloadHook } from './store.ts'

import { startMac } from './mac.ts'

startMac(() => { const s = document.querySelector<HTMLInputElement>('.search input'); s?.focus(); s?.select() })

/* Offline: the worker precaches the whole app. It waits rather than swapping itself in under an
   open note; checkUpdate (store.ts) tells you, and Reload lets it in. Offline, reloading must not
   empty anything: the worker is the only copy of the app there is. */
const updateSW = registerSW({
  onNeedRefresh: () => void checkUpdate(true),
  onRegisteredSW: (_url, r) => { if (r) setInterval(() => void r.update(), 15 * 60_000) },
})
reloadHook.fn = () => void updateSW(true)

startSync()
createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>)
