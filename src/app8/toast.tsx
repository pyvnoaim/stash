/* The message at the foot of the window. One at a time, and only the newest can be undone: what came before may have been built on since.
   A new one comes up in front as the last sinks back behind it. It waits while the pointer or the keyboard is on it, and a pull down sends it away. */
import { useEffect, useLayoutEffect, useRef } from 'react'
import { X } from 'lucide-react'
import { calm, EASE, fadeAway } from './motion.ts'
import { closeToast, getState, type State } from './store.ts'

type Said = NonNullable<State['toast']>

function Toast({ t }: { t: Said }) {
  const el = useRef<HTMLDivElement>(null), y = useRef<number | null>(null), over = useRef(false)
  useLayoutEffect(() => {
    const e = el.current!
    if (!calm()) e.animate([{ opacity: 0, transform: 'translateY(16px) scale(0.97)' }, { opacity: 1, transform: 'none' }], { duration: 340, easing: 'cubic-bezier(0.16, 1, 0.3, 1)' })
    return () => { const next = getState().toast; fadeAway(e, next ? { transform: 'translateY(-8px) scale(0.94)' } : { transform: 'translateY(10px) scale(0.98)' }, next ? 200 : 160, { zIndex: '-1' }) }
  }, [])
  // its five seconds, held while it is pointed at or focused. `strict`: what it offers to undo is carried out by then
  const clock = useRef({ left: 5000, since: 0, timer: 0 })
  const run = () => {
    const c = clock.current
    if (t.stay || c.timer) return
    c.since = Date.now()
    c.timer = window.setTimeout(() => { if (getState().toast?.id === t.id) closeToast() }, c.left)
  }
  const hold = () => {
    const c = clock.current
    if (t.strict || !c.timer) return
    clearTimeout(c.timer); c.timer = 0
    c.left = Math.max(1200, c.left - (Date.now() - c.since))
  }
  const go = () => { if (el.current && !over.current && !el.current.contains(document.activeElement)) run() }
  useEffect(() => {
    run()
    const c = clock.current
    return () => { clearTimeout(c.timer); c.timer = 0 }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  const drop = (e: React.PointerEvent, cancel = false) => {
    if (y.current === null) return
    const d = e.clientY - y.current, b = el.current!
    y.current = null
    if (!cancel && d > 18) { closeToast(); return }
    b.style.translate = ''
    if (d > 0 && !calm()) b.animate([{ translate: `0 ${d}px` }, { translate: '0 0' }], { duration: 240, easing: EASE })
  }
  return (
    <div ref={el} className="toast" onPointerEnter={(e) => { if (e.pointerType !== 'touch') { over.current = true; hold() } }} onPointerLeave={() => { over.current = false; go() }} onFocus={hold} onBlur={() => setTimeout(go)}
      onPointerDown={(e) => { if (e.button || (e.target as HTMLElement).closest('button')) return; y.current = e.clientY; e.currentTarget.setPointerCapture(e.pointerId) }}
      onPointerMove={(e) => { if (y.current !== null) e.currentTarget.style.translate = `0 ${Math.max(0, e.clientY - y.current)}px` }}
      onPointerUp={drop} onPointerCancel={(e) => drop(e, true)}>
      <span>{t.text}</span>
      {t.undo && <button type="button" className="act" onClick={t.undo}>{t.label ?? 'Undo'}</button>}
      <button type="button" className="shut" aria-label="Dismiss" onClick={closeToast}><X size={14} strokeWidth={1.75} aria-hidden="true" /></button>
    </div>
  )
}
/** There from the start, so that a screen reader hears what is put in it. */
export const Toasts = ({ t }: { t: State['toast'] }) => <div role="status" className="toasts">{t && <Toast key={t.id} t={t} />}</div>
