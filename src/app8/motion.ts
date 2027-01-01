/* The small movements every page shares: what goes fades on its own, what stays glides to its new place. */
import { useLayoutEffect, useRef, type RefObject } from 'react'

export const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches
export const EASE = 'cubic-bezier(0.2, 0.9, 0.25, 1)'

/** A picture of `el` that goes on fading where it stood, once React has taken the real one away. Call it while `el` is still there. */
export function fadeAway(el: HTMLElement, to: Keyframe, ms = 120, style: Partial<CSSStyleDeclaration> = {}) {
  const home = el.parentElement
  if (!home || calm()) return
  const ghost = el.cloneNode(true) as HTMLElement
  ghost.inert = true; ghost.setAttribute('aria-hidden', 'true'); ghost.style.pointerEvents = 'none'
  for (const e of [ghost, ...ghost.querySelectorAll('[data-k], [data-folder], [id]')]) { e.removeAttribute('data-k'); e.removeAttribute('data-folder'); e.removeAttribute('id') }
  Object.assign(ghost.style, style)
  const at = [...el.querySelectorAll('.scroll')].map((e) => e.scrollTop)
  queueMicrotask(() => {
    // still there: it was only looked at (StrictMode), not taken away
    if (el.isConnected || !home.isConnected) return
    home.append(ghost)
    ghost.querySelectorAll('.scroll').forEach((e, i) => { e.scrollTop = at[i] })   // a copy starts at its top
    ghost.animate([{}, { opacity: 0, ...to }], { duration: ms, easing: 'ease-out', fill: 'forwards' }).onfinish = () => ghost.remove()
  })
}

/** Rows marked `data-k` in `box`: when `sig` changes, those that stay glide to where they are now, a new one fades in, and with
 *  `fade` one that went fades where it was. `box` has to be what they are positioned by. */
export function useGlide(box: RefObject<HTMLElement | null>, sig: string, fade = false) {
  const was = useRef<Map<string, { el: HTMLElement, top: number }> | null>(null)
  useLayoutEffect(() => {
    const b = box.current
    if (!b) { was.current = null; return }
    const now = new Map([...b.querySelectorAll<HTMLElement>('[data-k]')].map((el) => [el.dataset.k!, { el, top: el.offsetTop }])), old = was.current
    was.current = now
    // a dragged folder brings its own (sort.ts)
    if (!old || calm() || document.documentElement.classList.contains('sorting')) return
    const seen = (top: number) => top > b.scrollTop - 80 && top < b.scrollTop + b.clientHeight + 40
    for (const [k, { el, top }] of now) {
      const from = old.get(k)?.top
      if (from === undefined) { if (seen(top)) el.animate([{ opacity: 0, transform: 'translateY(-4px)' }, { opacity: 1, transform: 'none' }], { duration: 240, easing: EASE }) }
      else if (from !== top && (seen(top) || seen(from))) el.animate([{ transform: `translateY(${from - top}px)` }, { transform: 'none' }], { duration: 260, easing: EASE })
    }
    if (fade) for (const [k, { el, top }] of old) {
      if (now.has(k) || !seen(top)) continue
      const g = el.cloneNode(true) as HTMLElement
      g.inert = true; g.setAttribute('aria-hidden', 'true'); g.removeAttribute('data-k'); g.classList.remove('on')
      Object.assign(g.style, { position: 'absolute', top: top + 'px', left: '0', right: '6px', width: 'auto', pointerEvents: 'none' })
      b.append(g)
      g.animate([{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'scale(0.98)' }], { duration: 140, easing: 'ease-out', fill: 'forwards' }).onfinish = () => g.remove()
    }
  }, [box, sig, fade])
}

/** For a `.seg`: what marks the chosen one slides over from the last. */
export const slides = (el: HTMLElement | null) => {
  if (!el) return
  let last = el.querySelector<HTMLElement>(':scope > .on')
  const look = new MutationObserver(() => {
    const on = el.querySelector<HTMLElement>(':scope > .on'), from = last
    if (on === from) return
    last = on
    if (!on || !from?.isConnected || calm()) return
    on.animate([{ left: from.offsetLeft - on.offsetLeft + 'px', width: from.offsetWidth + 'px' }, { left: '0px', width: on.offsetWidth + 'px' }], { duration: 260, easing: EASE, pseudoElement: '::before' })
  })
  look.observe(el, { subtree: true, attributeFilter: ['class'] })
  return () => look.disconnect()
}

/** What is in the hand, hanging from where it was taken: it comes after the hand on a stiff spring and leans the way that goes.
 *  `to` moves it on by a frame (`vx`: how fast the hand goes sideways, px/ms) and says whether it is still on its way. */
export function hung(x: number, y: number) {
  const h = { x, y, vx: 0, vy: 0, lean: 0, up: 0, t: performance.now() }
  return {
    h,
    to(tx: number, ty: number, vx: number) {
      const t = performance.now(), dt = Math.min(32, t - h.t) / 1000
      h.t = t
      if (calm()) { h.x = tx; h.y = ty; return false }
      for (let i = 0; i < 4; i++) {
        h.vx += (900 * (tx - h.x) - 57 * h.vx) * dt / 4; h.vy += (900 * (ty - h.y) - 57 * h.vy) * dt / 4
        h.x += h.vx * dt / 4; h.y += h.vy * dt / 4
      }
      const f = Math.min(1, dt * 11)
      h.lean += (Math.max(-3.5, Math.min(3.5, vx * 3.2)) - h.lean) * f; h.up += (1 - h.up) * f
      return Math.hypot(tx - h.x, ty - h.y) > 0.1 || Math.abs(h.lean) > 0.01 || h.up < 0.99
    },
    get turn() { return `rotate(${h.lean.toFixed(3)}deg) scale(${(1 + 0.03 * h.up).toFixed(4)})` },
  }
}
/** A card is growing into its page or going back (board.tsx): what goes then does not fade by itself too. */
export const turning = { on: false }
