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
/* Reload always ends on the newest build. With a new worker already waiting, it is let in. The
   update is often noticed first by version.json, though, before the worker has fetched anything:
   then there is nothing waiting to let in, and the old worker would serve the old build again. So
   it and its caches go, and the page comes back from the network. Offline, nothing is taken away:
   the old build is the only copy there is. */
reloadHook.fn = () => void (async () => {
  const r = await navigator.serviceWorker?.getRegistration()
  if (r?.waiting) return void updateSW(true)
  if (!navigator.onLine) return location.reload()
  await Promise.all([r?.unregister(), ...(await caches.keys()).map((k) => caches.delete(k))]).catch(() => {})
  location.reload()
})()

startSync()
createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>)
