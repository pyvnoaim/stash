/** English in a note, checked by the Mac app like any other field (Stash.swift, Writing): the text goes there as it is
 *  typed, the underlines come back, and pointing at one says what is wrong. */
import { StateEffect, StateField, type Extension } from '@codemirror/state'
import { Decoration, EditorView, ViewPlugin, hoverTooltip, type DecorationSet, type ViewUpdate } from '@codemirror/view'
import { names, prose } from '../lib/writing.ts'
import { noteDrop, noteLeft, noteText, type NoteHint } from './mac.ts'

const setFx = StateEffect.define<NoteHint[]>()
const marks = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(d, tr) {
    d = d.map(tr.changes)
    for (const e of tr.effects) if (e.is(setFx)) d = Decoration.set(e.value.map((hint) => Decoration.mark({ class: 'cm-fix', hint }).range(hint.from, hint.to)), true)
    return d
  },
  provide: (f) => EditorView.decorations.from(f),
})

const ENDS: Record<string, string> = { one: 'st', two: 'nd', few: 'rd' }
const nth = (n: number) => n + (ENDS[new Intl.PluralRules('en', { type: 'ordinal' }).select(n)] ?? 'th')

const pointed = hoverTooltip((view, pos) => {
  let at: { from: number, to: number, hint: NoteHint } | null = null
  view.state.field(marks).between(pos, pos, (from, to, d) => { at = { from, to, hint: d.spec.hint as NoteHint } })
  if (!at) return null
  const { from, to, hint } = at as { from: number, to: number, hint: NoteHint }
  return {
    pos: from, end: to,
    create() {
      const dom = document.createElement('div')
      dom.className = 'cm-fixer'
      const el = (tag: string, text: string, into: HTMLElement, act?: () => void) => {
        const x = into.appendChild(document.createElement(tag))
        x.textContent = text
        // the cursor stays in the text
        if (act) { (x as HTMLButtonElement).type = 'button'; x.onmousedown = (e) => e.preventDefault(); x.onclick = act }
        return x
      }
      const gone = () => view.dispatch({ effects: setFx.of(all(view).filter((h) => h.from !== from)) })
      el('s', hint.wrong, dom); dom.append(' '); el('b', hint.right, dom)
      if (hint.why) el('p', hint.why, dom)
      const foot = el('footer', '', dom)
      el('span', hint.seen ? `${nth(hint.seen + 1)} time` : 'First time', foot)
      el('button', 'Ignore', foot, () => { noteDrop(hint, false); gone() })
      el('button', 'Not a mistake', foot, () => { noteDrop(hint, true); gone() })
      el('button', 'Fix', foot, () => view.dispatch({ changes: { from, to, insert: hint.right }, userEvent: 'input.type' })).className = 'go'
      return { dom }
    },
  }
}, { hoverTime: 150, hideOn: (tr) => tr.docChanged || tr.effects.some((e) => e.is(setFx)) })

/** The hints as they stand now, moved along with the text. */
function all(view: EditorView): NoteHint[] {
  const out: NoteHint[] = []
  view.state.field(marks).between(0, view.state.doc.length, (from, to, d) => { out.push({ ...(d.spec.hint as NoteHint), from, to }) })
  return out
}

/** `typed`: whether the change under way is made in this editor; what sync or Claude writes is not checked. */
export const english = (id: string, typed: () => boolean): Extension => [marks, pointed, ViewPlugin.fromClass(class {
  n = 0
  timer = 0
  held = false
  view: EditorView
  constructor(view: EditorView) {
    this.view = view
    this.send(false)
    addEventListener('stash:hints', this.got)
  }
  /** Once a note has named or held a password or key it stays unchecked while open: without it, its old lines would look like new ones. */
  text(doc: string) { this.held ||= names(doc); return this.held ? doc.replace(/[^\n]/g, ' ') : prose(doc) }
  send(typed: boolean) { clearTimeout(this.timer); this.timer = 0; noteText(id, this.text(this.view.state.doc.toString()), this.n, typed) }
  update(u: ViewUpdate) {
    if (!u.docChanged) return
    // one that came by itself goes at once, and what was typed just before it goes first
    // by hand is typed, deleted or undone; what is pasted or dropped in was written elsewhere
    const hand = typed() && u.transactions.every((t) => !t.docChanged || ['input.type', 'delete', 'undo', 'redo'].some((e) => t.isUserEvent(e)))
    if (!hand) { if (this.timer) { clearTimeout(this.timer); noteText(id, this.text(u.startState.doc.toString()), this.n, true) } this.n++; this.send(false); return }
    this.n++
    if (!this.timer) this.timer = window.setTimeout(() => this.send(true), 200)
  }
  got = (e: Event) => {
    const m = JSON.parse(String((e as CustomEvent).detail)) as { id: string, n: number, hints: NoteHint[] }
    // of the text as it stands, not as it was a few keys ago
    if (m.id !== id || m.n !== this.n) return
    // a date, a tag or a mark between the words was blanked out for the check, and Fix would take it away: no hint there
    const doc = this.view.state.doc
    this.view.dispatch({ effects: setFx.of(m.hints.filter((h) => h.to <= doc.length && doc.sliceString(h.from, h.to).toLowerCase() === h.wrong.toLowerCase())) })
  }
  destroy() {
    if (this.timer) this.send(true)
    removeEventListener('stash:hints', this.got)
    noteLeft()
  }
})]
