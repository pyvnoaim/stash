/**
 * The note editor: CodeMirror over plain markdown, styled as you type. Markers (`##`, `**`, `[[ ]]`,
 * `> `) step aside on every line but the one you are on; a checkbox is a real box; `@2026-12-04`
 * reads as a date chip until the cursor is inside it (a click on it changes the day); `@` lists days,
 * `#` your tags and `[[` your notes as you type; a pasted link comes in under its page's title.
 * The note's first line, its title, lives in its own field above this, so the text here is the rest.
 */
import { useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { flushSync } from 'react-dom'
import { Bold, CornerUpRight, Heading, Link2, List, ListChecks, type LucideIcon } from 'lucide-react'
import { EditorState, Prec, RangeSetBuilder, StateEffect, StateField, type Range, type Text } from '@codemirror/state'
import { Decoration, EditorView, ViewPlugin, WidgetType, keymap, placeholder, showTooltip, type DecorationSet, type Tooltip, type ViewUpdate } from '@codemirror/view'
import { defaultKeymap, history, historyKeymap } from '@codemirror/commands'
import { resolveDay } from '../lib/notes.ts'
import { BARE_URL, boldSpan, changed, found, indent, indentOf, linkSpan, linkTo, markLen, plain, setKind, urlCuts, withChildren, wordsIn, type LineKind } from '../lib/format.ts'
import { mac, readClips } from './mac.ts'
import { english } from './english.ts'
import { bucket, dayLabel, factsOf, folderPath, getState, linker, live, titleOf, toast, uploadPicture } from './store.ts'

/** A date in the text was clicked: where its picker goes, and what to do with the day picked. */
export interface ChipClick { x: number, y: number, value: string, pick: (d: string | null) => void }
/** Lines to go to another note: `cut` takes them out, or says no when the text has changed since. */
export interface LinesMove { x: number, y: number, text: string, cut: () => boolean }

class Check extends WidgetType {
  readonly on: boolean
  readonly pos: number
  constructor(on: boolean, pos: number) { super(); this.on = on; this.pos = pos }
  eq(o: Check) { return o.on === this.on && o.pos === this.pos }
  toDOM(view: EditorView) {
    const b = document.createElement('button')
    b.type = 'button'
    b.className = 'chk' + (this.on ? ' on' : '')
    b.setAttribute('role', 'checkbox')
    b.setAttribute('aria-checked', String(this.on))
    b.setAttribute('aria-label', 'Done')
    b.innerHTML = '<svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2.5 6.2l2.3 2.3 4.7-5"/></svg>'
    b.onmousedown = (e) => {
      e.preventDefault()
      view.dispatch({ changes: { from: this.pos + 3, to: this.pos + 4, insert: this.on ? ' ' : 'x' } })
    }
    return b
  }
  ignoreEvent() { return false }
}

/** `@2026-12-04` (and a time after it, `@2026-12-04 14:00`) as a chip: red once it has passed, unless
 *  its task is ticked. A click opens the date picker, and the day picked is written over the old one. */
class Chip extends WidgetType {
  readonly iso: string
  readonly time: string | undefined
  readonly late: boolean
  constructor(iso: string, time: string | undefined, late: boolean) { super(); this.iso = iso; this.time = time; this.late = late }
  eq(o: Chip) { return o.iso === this.iso && o.time === this.time && o.late === this.late }
  toDOM(view: EditorView) {
    const s = document.createElement('span')
    s.className = 'chip' + (this.late ? ' late' : '')
    s.textContent = dayLabel(this.iso) + (this.time ? ' ' + this.time : '')
    s.title = 'Change date'
    s.onmousedown = (e) => e.preventDefault()
    s.onclick = () => {
      const r = s.getBoundingClientRect(), from = view.posAtDOM(s), was = '@' + this.iso, all = was + (this.time ? ' ' + this.time : '')
      const pick = (d: string | null) => {
        if (view.state.sliceDoc(from, from + all.length) !== all) { toast('The text changed, so the date did not'); return }
        // the space before it goes too, unless it is the bullet's or the checkbox's own
        const ln = view.state.doc.lineAt(from)
        const gap = from - ln.from > markLen(ln.text) && ln.text[from - ln.from - 1] === ' ' ? 1 : 0
        view.dispatch({ changes: d ? { from: from + 1, to: from + was.length, insert: d } : { from: from - gap, to: from + all.length } })
      }
      s.dispatchEvent(new CustomEvent<ChipClick>('chip', { bubbles: true, detail: { x: r.left, y: r.bottom + 6, value: this.iso, pick } }))
    }
    return s
  }
}

/** A list's "- " drawn as a dot, hung in the margin so wrapped lines line up with the text. */
class Dot extends WidgetType {
  eq() { return true }
  toDOM() { const s = document.createElement('span'); s.className = 'cm-dot'; s.textContent = '•'; return s }
}

class Picture extends WidgetType {
  readonly src: string
  readonly alt: string
  readonly on: boolean
  constructor(src: string, alt: string, on: boolean) { super(); this.src = src; this.alt = alt; this.on = on }
  eq(o: Picture) { return o.src === this.src && o.alt === this.alt && o.on === this.on }
  toDOM() {
    const img = document.createElement('img')
    img.className = 'cm-pic' + (this.on ? ' on' : '')
    img.src = this.src
    img.alt = this.alt
    img.loading = 'lazy'
    return img
  }
}

/** Where the middle of a long address is out of sight. */
class Gap extends WidgetType {
  eq() { return true }
  toDOM() { const s = document.createElement('span'); s.textContent = '…'; return s }
}

/** The arrow after a link to a page: a plain click opens it, also while you type. */
class Open extends WidgetType {
  readonly url: string
  constructor(url: string) { super(); this.url = url }
  eq(o: Open) { return o.url === this.url }
  toDOM() {
    const b = document.createElement('button')
    b.type = 'button'
    b.className = 'cm-open'
    b.title = 'Open link'
    b.setAttribute('aria-label', `Open ${this.url}`)
    b.innerHTML = '<svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 9l6-6M4 3h5v5"/></svg>'
    b.onmousedown = (e) => e.preventDefault() // the cursor stays where it is
    b.onclick = () => window.open(this.url, '_blank', 'noreferrer')
    return b
  }
}

const hide = Decoration.replace({})
const gap = Decoration.replace({ widget: new Gap() })
const open = (url: string) => Decoration.widget({ widget: new Open(url), side: 1 })
const mark = (cls: string, attrs?: Record<string, string>) => Decoration.mark({ class: cls, attributes: attrs })
const line = (cls: string, attrs?: Record<string, string>) => Decoration.line({ class: cls, attributes: attrs })
/** How deep a list line hangs, for its padding; its own spaces are put away. */
const deep = (text: string) => ({ style: `--d: ${indentOf(text) / 2}` })

const INLINE = new RegExp(/\*\*([^*]+)\*\*|`([^`]+)`|\[\[([^\]]+)\]\]|(?<![\p{L}\p{N}])#(\p{L}[\p{L}\p{N}_-]*)|@(\d{4}-\d{2}-\d{2})(?: (\d{1,2}:\d{2})(?!\d))?|\[([^\]\n]+)\]\((https?:\/\/[^)\s]+)\)/u.source + `|(${BARE_URL.source})`, 'gu')

function decorate(view: EditorView): DecorationSet {
  const out: Range<Decoration>[] = []
  const sel = view.state.selection
  /* without focus there is no line you are on: the idle cursor sits at the start of the text, and
     that line kept its markers showing while you only read the note */
  const ranges = view.hasFocus ? sel.ranges : []
  const active = new Set(ranges.map((r) => view.state.doc.lineAt(r.head).number))
  const cursorIn = (from: number, to: number) => ranges.some((r) => r.head >= from && r.head <= to)
  const marked = (from: number, to: number) => {
    let hit = false
    view.state.field(foundMarks, false)?.between(from, to, (a, b) => { if (a < to && b > from) hit = true })
    return hit
  }
  for (const { from, to } of view.visibleRanges) {
    for (let pos = from; pos <= to;) {
      const ln = view.state.doc.lineAt(pos)
      const text = ln.text
      const on = active.has(ln.number)
      let body = 0 // where the inline part of the line starts
      const h = text.match(/^(#{1,3}) /)
      const task = text.match(/^(\s*)- \[([ xX])\] /)
      const quote = text.match(/^> /)
      const li = !task && text.match(/^(\s*)[-*] /)
      /* a picture on a line of its own is always the picture, never its markdown: the cursor on its
         line outlines it, and Backspace or Delete takes it whole (the range is atomic, see below) */
      const pic = text.match(/^!\[([^\]]*)\]\(((?:\/api\/blob\/[0-9a-f]{32})|https:\/\/[^)\s]+)\)\s*$/)
      if (pic) {
        out.push(Decoration.replace({ widget: new Picture(pic[2], pic[1], on) }).range(ln.from, ln.to))
        pos = ln.to + 1
        continue
      } else if (/^(-{3,}|\*{3,}|_{3,})\s*$/.test(text)) {
        // a rule: a drawn line, its dashes back on the line you are on
        if (on) out.push(mark('cm-mark').range(ln.from, ln.to))
        else out.push(line('cm-hr').range(ln.from), hide.range(ln.from, ln.to))
      } else if (h) {
        out.push(line('cm-h' + h[1].length).range(ln.from))
        out.push((on ? mark('cm-mark') : hide).range(ln.from, ln.from + h[0].length))
        body = h[0].length
      } else if (task) {
        const at = ln.from + task[1].length
        const done = task[2] !== ' '
        // wrapped lines of a task hang under its text, not under its box
        out.push(line('cm-task', deep(text)).range(ln.from))
        if (at > ln.from) out.push(hide.range(ln.from, at))
        out.push(Decoration.replace({ widget: new Check(done, at) }).range(at, at + 6))
        if (done && ln.to > at + 6) out.push(mark('cm-done').range(at + 6, ln.to))
        body = task[0].length
      } else if (li) {
        const at = ln.from + li[1].length
        out.push(line('cm-li', deep(text)).range(ln.from))
        if (at > ln.from) out.push(hide.range(ln.from, at))
        out.push(Decoration.replace({ widget: new Dot() }).range(at, at + 2))
        body = li[0].length
      } else if (quote) {
        out.push(line('cm-quote').range(ln.from))
        if (!on) out.push(hide.range(ln.from, ln.from + 2))
        body = 2
      }
      for (const m of text.slice(body).matchAll(INLINE)) {
        const s = ln.from + body + m.index!
        const e = s + m[0].length
        if (m[1] !== undefined) {
          if (!on) out.push(hide.range(s, s + 2))
          out.push(mark('cm-strong').range(s + 2, e - 2))
          if (!on) out.push(hide.range(e - 2, e))
        } else if (m[2] !== undefined) out.push(mark('cm-code').range(s, e))
        else if (m[3] !== undefined) {
          if (!on) out.push(hide.range(s, s + 2))
          out.push(mark('cm-link', { 'data-link': m[3] }).range(s + 2, e - 2))
          if (!on) out.push(hide.range(e - 2, e))
        } else if (m[4] !== undefined) out.push(mark('cm-tag', { 'data-tag': m[4].toLowerCase() }).range(s, e))
        else if (m[5] !== undefined && resolveDay(m[5])) {
          if (!cursorIn(s, e)) out.push(Decoration.replace({ widget: new Chip(m[5], m[6], bucket(m[5]) === 'over' && !(task && task[2] !== ' ')) }).range(s, e))
        } else if (m[7] !== undefined) {
          // [title](https://…): the title as a link, its brackets and address out of sight off the line you are on
          if (!on) out.push(hide.range(s, s + 1))
          out.push(mark('cm-link', { 'data-url': m[8], title: m[8] }).range(s + 1, s + 1 + m[7].length))
          if (!on) out.push(hide.range(s + 1 + m[7].length, e))
          out.push(open(m[8]).range(e))
        } else if (m[9] !== undefined) {
          // a bare address: short off the line you are on, whole on it and where a search found something in it
          out.push(mark('cm-link', { 'data-url': m[9], title: m[9] }).range(s, e))
          if (!on && !marked(s, e)) {
            const { lead, cuts } = urlCuts(m[9])
            out.push(hide.range(s, s + lead))
            for (const [a, b] of cuts) out.push(gap.range(s + a, s + b))
          }
          out.push(open(m[9]).range(e))
        }
      }
      pos = ln.to + 1
    }
  }
  // RangeSetBuilder needs them in order, and a replace must come before marks that start with it
  out.sort((a, b) => a.from - b.from || a.value.startSide - b.value.startSide)
  const b = new RangeSetBuilder<Decoration>()
  let last = -1
  for (const r of out) {
    if (r.from < last && r.value.spec.widget) continue // never let two replacements overlap
    b.add(r.from, r.to, r.value)
    if (r.value.spec.widget || r.value === hide) last = r.to
  }
  return b.finish()
}

const settle = StateEffect.define<null>()

const styling = ViewPlugin.fromClass(class {
  decorations: DecorationSet
  atoms: DecorationSet
  /* While the mouse is down, and a moment after for a double click, the line it is on stays as it was:
     an address growing to its full length under the pointer would turn a click into a selection. */
  held = false
  timer = 0
  readonly view: EditorView
  readonly up = () => {
    if (!this.held) return
    clearTimeout(this.timer)
    this.timer = window.setTimeout(() => { this.held = false; this.view.dispatch({ effects: settle.of(null) }) }, 250)
  }
  constructor(view: EditorView) {
    this.view = view
    this.decorations = decorate(view)
    this.atoms = this.solid()
    addEventListener('mouseup', this.up); addEventListener('dragend', this.up)
  }
  /** What is replaced, without the marks: a link's or bold text's own letters are typed in one by one. */
  solid() { return this.decorations.update({ filter: (_a, _b, d) => d.point }) }
  update(u: ViewUpdate) {
    const settled = u.transactions.some((t) => t.effects.some((e) => e.is(settle) || e.is(findFx)))
    if (u.docChanged || u.viewportChanged || settled || (!this.held && (u.selectionSet || u.focusChanged))) {
      this.decorations = decorate(u.view)
      this.atoms = this.solid()
    }
  }
  destroy() { clearTimeout(this.timer); removeEventListener('mouseup', this.up); removeEventListener('dragend', this.up) }
}, {
  decorations: (v) => v.decorations,
  eventHandlers: { mousedown(e) { if (e.button === 0 && !e.ctrlKey) { clearTimeout(this.timer); this.held = true } } },
  // the cursor steps over a picture and a delete removes all of it, rather than eating its markdown a letter at a time
  provide: (p) => EditorView.atomicRanges.of((view) => view.plugin(p)?.atoms ?? Decoration.none),
})

const dates = EditorView.inputHandler.of((view, from, to, text) => {
  if (text !== ' ' && text !== '\n') return false
  const ln = view.state.doc.lineAt(from)
  // only an @ that starts a word: `react@18.2` and `a@b.com` stay as they are
  const m = ln.text.slice(0, from - ln.from).match(/(?<!\S)@([a-zA-Z0-9.]+)$/)
  const iso = m && resolveDay(m[1])
  if (!iso) return false
  const start = from - m![1].length
  view.dispatch({ changes: { from: start, to, insert: iso + text }, selection: { anchor: start + iso.length + text.length } })
  return true
})

/** The lines the selection touches, 1-based. A triple click ends at the start of the next line: not that one. */
function touched(v: EditorView): [number, number] {
  const { from, to } = v.state.selection.main
  const a = v.state.doc.lineAt(from), b = v.state.doc.lineAt(to)
  return [a.number, b.number > a.number && to === b.from ? b.number - 1 : b.number]
}
const allLines = (v: EditorView) => v.state.doc.toString().split('\n')
function swap(v: EditorView, a: number, b: number, lines: string[]) {
  const from = v.state.doc.line(a).from
  // line by line, so the cursor keeps its place in its own line
  const changes = lines.flatMap((l, i) => {
    const old = v.state.doc.line(a + i)
    if (old.text === l) return []
    let end = 0
    while (end < Math.min(old.text.length, l.length) && old.text[old.text.length - 1 - end] === l[l.length - 1 - end]) end++
    return [{ from: old.from, to: old.to - end, insert: l.slice(0, l.length - end) }]
  })
  const cs = v.state.changes(changes), sel = v.state.selection.main
  v.dispatch({ changes: cs, selection: sel.empty ? { anchor: cs.mapPos(sel.head, 1) } : { anchor: cs.mapPos(from, -1), head: cs.mapPos(v.state.doc.line(b).to, 1) }, scrollIntoView: true })
}
/** Tab and Shift+Tab in a list: a point goes under the one above it, or back out, with its own sub-points.
 *  Anywhere else Tab still leaves the editor. */
const step = (dir: 1 | -1) => (v: EditorView) => {
  const [a, b] = touched(v)
  const r = indent(allLines(v), a - 1, b - 1, dir)
  if (!r) return false
  swap(v, a, a + r.lines.length - 1, r.lines)
  return true
}

/* ---------- the bar over selected text ---------- */
/** The selected words, line by line: no markers, no spaces at the ends. */
function spans(v: EditorView) {
  const { from, to } = v.state.selection.main
  const [a, b] = touched(v)
  const out: { at: number, text: string, s: number, e: number }[] = []
  for (let n = a; n <= b; n++) {
    const ln = v.state.doc.line(n)
    const w = wordsIn(ln.text, Math.max(0, from - ln.from), Math.min(ln.length, to - ln.from))
    if (w) out.push({ at: ln.from, text: ln.text, s: w[0], e: w[1] })
  }
  return out
}
function bold(v: EditorView) {
  const all = spans(v).flatMap((x) => { const w = boldSpan(x.text, x.s, x.e); return w ? [{ at: x.at, ...w }] : [] })
  if (!all.length) return false
  const off = all.every((x) => x.on)
  const cs = v.state.changes(all.map((x) => ({ from: x.at + x.from, to: x.at + x.to, insert: off ? x.plain : `**${x.plain}**` })))
  const last = all[all.length - 1]
  v.dispatch({ changes: cs, selection: { anchor: cs.mapPos(all[0].at + all[0].from, -1), head: cs.mapPos(last.at + last.to, 1) } })
  return true
}
const kind = (v: EditorView, k: LineKind) => { const [a, b] = touched(v); swap(v, a, b, setKind(allLines(v).slice(a - 1, b), k)) }
/** The selected words become a link to `url`: words on one line only. */
function linkWords(v: EditorView, url: string) {
  const all = spans(v), w = all[0]
  const c = all.length === 1 ? linkSpan(w.text, w.s, w.e, url) : null
  if (!c) return false
  v.dispatch({ changes: { from: w.at + c.from, to: w.at + c.to, insert: c.insert }, selection: { anchor: w.at + c.from + c.insert.length } })
  return true
}
/* The words of the search a note was opened by, marked until something is typed. */
const findFx = StateEffect.define<[number, number][]>()
const foundMark = Decoration.mark({ class: 'cm-found' })
const foundMarks = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(v, tr) {
    for (const e of tr.effects) if (e.is(findFx)) return Decoration.set(e.value.map(([a, b]) => foundMark.range(a, b)), true)
    return tr.docChanged ? Decoration.none : v
  },
  provide: (f) => EditorView.decorations.from(f),
})
const barOff = StateEffect.define<null>()

function Bar({ view, onMove }: { view: EditorView, onMove: (m: LinesMove) => void }) {
  const [url, setUrl] = useState<string | null>(null)
  const b = (label: string, I: LucideIcon, act: (e: React.MouseEvent) => void, text?: string) => (
    <button type="button" aria-label={label} onClick={act}><I size={16} strokeWidth={1.75} aria-hidden="true" />{text}</button>
  )
  const move = (e: React.MouseEvent) => {
    const [a, b0] = touched(view)
    const doc = view.state.doc, from = doc.line(a).from, to = doc.line(withChildren(allLines(view), a - 1, b0 - 1) + 1).to
    const text = doc.sliceString(from, to)
    const r = e.currentTarget.getBoundingClientRect()
    onMove({ x: r.left, y: r.bottom + 6, text, cut: () => {
      if (view.state.sliceDoc(from, to) !== text) return false
      const end = view.state.doc.length
      view.dispatch({ changes: to < end ? { from, to: to + 1 } : { from: Math.max(0, from - 1), to }, selection: { anchor: to < end ? from : Math.max(0, from - 1) } })
      return true
    } })
    view.dispatch({ effects: barOff.of(null) })
  }
  if (url !== null) return (
    <input autoFocus aria-label="Link to" placeholder="Paste a link, then Enter" value={url} onChange={(e) => setUrl(e.target.value)}
      onKeyDown={(e) => {
        e.stopPropagation()
        const to = linkTo(url)
        if (e.key === 'Enter' && to) { e.preventDefault(); linkWords(view, to); view.focus() }
        else if (e.key === 'Escape') { e.preventDefault(); view.focus(); view.dispatch({ effects: barOff.of(null) }) }
      }} />
  )
  return (
    // the mousedown would take the selection away before the click lands
    <div role="toolbar" aria-label="Format" onMouseDown={(e) => e.preventDefault()}>
      {b('Bold', Bold, () => bold(view))}
      {b('Heading', Heading, () => kind(view, 'heading'))}
      {b('Bullet', List, () => kind(view, 'bullet'))}
      {b('Checkbox', ListChecks, () => kind(view, 'task'))}
      {b('Link', Link2, () => {
        const s = spans(view)
        if (s.length !== 1 || !linkSpan(s[0].text, s[0].s, s[0].e, '')) toast(s.length > 1 ? 'A link has to be on one line' : 'That is a link already')
        else setUrl('')
      })}
      <i />
      {b('Move to another note', CornerUpRight, move, 'Move to')}
    </div>
  )
}

function selectionBar(onMove: (m: LinesMove) => void) {
  const create = (view: EditorView) => {
    const dom = document.createElement('div')
    dom.className = 'fmt'
    const root = createRoot(dom)
    // drawn at once: the bar is placed by its size
    flushSync(() => root.render(<Bar view={view} onMove={onMove} />))
    return { dom, offset: { x: 0, y: 6 }, destroy: () => { setTimeout(() => root.unmount()) } }
  }
  // one for each side: CodeMirror keeps a bar with the same `create` on the side it first stood
  const over = (view: EditorView) => create(view), under = (view: EditorView) => create(view)
  const phone = matchMedia('(hover: none)').matches
  const field = StateField.define<Tooltip | null>({
    create: () => null,
    update(v, tr) {
      if (tr.effects.some((e) => e.is(barOff))) return null
      if (!tr.selection && !(v && tr.docChanged)) return v
      const { from, to } = tr.state.selection.main
      if (!tr.state.sliceDoc(from, to).trim()) return null
      /* over the text; under its last line on a phone, whose own copy and paste bar comes above, and from
         the first line, where it would lie on the note's folder, date and tags */
      const above = !phone && tr.state.doc.lineAt(from).number > 1
      const last = tr.state.doc.lineAt(to), end = to === last.from && to > from ? tr.state.doc.lineAt(to - 1) : last
      const pos = above ? from : Math.max(from, end.from)
      return v?.pos === pos && v.above === above ? v : { pos, above, create: above ? over : under }
    },
    provide: (f) => showTooltip.from(f),
  })
  return [field, Prec.high(EditorView.domEventHandlers({
    keydown: (e, view) => {
      if (e.key !== 'Escape' || !view.state.field(field)) return false
      e.preventDefault(); e.stopPropagation()
      view.dispatch({ effects: barOff.of(null) })
      return true
    },
    // gone with the focus, unless that went into the bar's own link field
    blur: (_, view) => { setTimeout(() => { if (view.dom.isConnected && !view.dom.contains(document.activeElement) && view.state.field(field)) view.dispatch({ effects: barOff.of(null) }) }) },
  }))]
}

/* Enter in a list carries it on: the next line starts with the same bullet, number (one up) or an
   empty checkbox; Enter on an empty item ends the list instead. Written out here rather than taken
   from @codemirror/lang-markdown, whose parser this editor never reads (the styling above is its own)
   and which brings HTML, CSS and JavaScript highlighting along with it. */
function continueList(v: EditorView) {
  const sel = v.state.selection.main
  if (!sel.empty) return false
  const ln = v.state.doc.lineAt(sel.head)
  const m = ln.text.match(/^(\s*)([-*+]|\d+[.)])( \[[ xX]\])? /)
  if (!m || sel.head < ln.from + m[0].length) return false
  if (ln.text.length === m[0].length) {
    // an empty sub-point goes one step out first
    if (m[1] && step(-1)(v)) return true
    // an empty item: the list is over, and the line goes back to plain text
    v.dispatch({ changes: { from: ln.from, to: ln.to, insert: '' }, selection: { anchor: ln.from } })
    return true
  }
  const n = /\d/.test(m[2]) ? `${parseInt(m[2]) + 1}${m[2].slice(-1)}` : m[2]
  const next = `\n${m[1]}${n}${m[3] ? ' [ ]' : ''} `
  v.dispatch({ changes: { from: sel.head, insert: next }, selection: { anchor: sel.head + next.length }, scrollIntoView: true })
  return true
}

function insertPictures(v: EditorView, files: File[], e: Event, at?: number) {
  const pics = files.filter((f) => /^image\/(png|jpeg|gif|webp)$/.test(f.type))
  if (!pics.length) return false
  e.preventDefault()
  void (async () => {
    for (const f of pics) {
      try {
        const url = await uploadPicture(f)
        const pos = at ?? v.state.selection.main.head
        const line = v.state.doc.lineAt(pos)
        const text = (line.text ? '\n' : '') + `![](${url})\n`
        v.dispatch({ changes: { from: line.to, insert: text }, selection: { anchor: line.to + text.length } })
      } catch (err) { toast(`Picture not added: ${(err as Error).message}`) }
    }
  })()
  return true
}

/* A list that opens as you type: `[[` lists notes to link to, `@` lists days. Narrowed as you type;
   ↑↓ pick, Enter or Tab puts it in, Esc closes the list. Written on CodeMirror's own tooltip rather
   than taken from @codemirror/autocomplete, which brings the language package and its parser along. */
interface Item { label: string, hint?: string, text: string }
interface PickList { from: number, open: number, items: Item[], i: number }
const pickFx = StateEffect.define<number>()
const closeFx = StateEffect.define<null>()

/** `re` matches the text before the cursor, its group 1 the query; `to` how far past the cursor the
 *  insert reaches (a `]]` already there is replaced, not doubled). */
function picker(re: RegExp, items: (q: string) => Item[], to: (view: EditorView, head: number) => number = (_, h) => h) {
  const field = StateField.define<PickList | null>({
    create: () => null,
    update(v, tr) {
      for (const e of tr.effects) {
        if (e.is(closeFx)) return null
        if (e.is(pickFx) && v) return { ...v, i: (e.value + v.items.length) % v.items.length }
      }
      // opened by typing only; moving the cursor keeps it in step or closes it
      if (!tr.docChanged && !(v && tr.selection)) return v
      const sel = tr.state.selection.main
      const ln = tr.state.doc.lineAt(sel.head)
      const m = sel.empty && ln.text.slice(0, sel.head - ln.from).match(re)
      if (!m) return null
      const list = items(m[1].toLowerCase()).slice(0, 8)
      const from = sel.head - m[1].length
      return list.length ? { from, open: from - (m[0].length - m[1].length) + (m[0].length - m[0].trimStart().length), items: list, i: 0 } : null
    },
    provide: (f) => showTooltip.from(f, (v) => v && {
      pos: v.open,
      create: (view) => {
        const dom = document.createElement('div')
        dom.className = 'cm-links'
        dom.setAttribute('role', 'listbox')
        v.items.forEach((t, i) => {
          const o = document.createElement('div')
          o.className = 'cm-links-o'
          o.setAttribute('role', 'option')
          o.setAttribute('aria-selected', String(i === v.i))
          o.textContent = t.label
          if (t.hint) { const h = document.createElement('span'); h.textContent = t.hint; o.append(h) }
          o.onmousedown = (e) => { e.preventDefault(); accept(view, i) }
          dom.append(o)
        })
        return { dom }
      },
    }),
  })
  const accept = (view: EditorView, i?: number) => {
    const v = view.state.field(field)
    if (!v) return false
    const head = view.state.selection.main.head
    const text = v.items[i ?? v.i].text
    view.dispatch({ changes: { from: v.from, to: to(view, head), insert: text }, selection: { anchor: v.from + text.length }, effects: closeFx.of(null) })
    return true
  }
  const move = (d: number) => (view: EditorView) => {
    const v = view.state.field(field)
    if (!v) return false
    view.dispatch({ effects: pickFx.of(v.i + d) })
    return true
  }
  return [field, Prec.highest(keymap.of([
    { key: 'ArrowDown', run: move(1) },
    { key: 'ArrowUp', run: move(-1) },
    { key: 'Enter', run: (view) => accept(view) },
    { key: 'Tab', run: (view) => accept(view) },
  ])), Prec.highest(EditorView.domEventHandlers({
    // Esc closes the list and goes no further: the app's own Esc (back to search) must not see it
    keydown: (e, view) => {
      if (e.key !== 'Escape' || !view.state.field(field)) return false
      e.preventDefault(); e.stopPropagation()
      view.dispatch({ effects: closeFx.of(null) })
      return true
    },
  }))]
}

/** The notes to link to but this one. Those that share a title each show their folder, and link by path. */
const linkTargets = (id: string) => {
  const { doc } = getState(), { ref, shared } = linker(doc), seen = new Set<string>()
  return live(doc).flatMap((n) => {
    const label = titleOf(n), text = ref(n), key = text.toLowerCase()
    if (n.id === id || !label || seen.has(key)) return []
    seen.add(key)
    return [{ label, text, ...(shared(n) && { hint: folderPath(doc, n.folder) }) }]
  })
}
const linkList = (targets: () => Item[]) => picker(/\[\[([^\]\n]*)$/, (q) => targets().filter((t) => t.text.toLowerCase().includes(q))
  .sort((a, b) => Number(!a.label.toLowerCase().startsWith(q)) - Number(!b.label.toLowerCase().startsWith(q)))
  .map((t) => ({ ...t, text: t.text + ']]' })),
(view, head) => (view.state.sliceDoc(head, head + 2) === ']]' ? head + 2 : head))

/* `@` after a space (not inside an email) lists today, tomorrow, next week and the days by name; what
   is typed as a date (24.12, 3d, 2w) shows as the one day it means */
const DAY_WORDS: [string, string][] = [['today', 'Today'], ['tomorrow', 'Tomorrow'], ['nextweek', 'Next week'],
  ...['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'].map((w): [string, string] => [w, w[0].toUpperCase() + w.slice(1)])]
const dayItem = (label: string, iso: string) =>
  ({ label, hint: new Date(iso + 'T12:00').toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' }), text: iso + ' ' })
const dateList = picker(/(?:^|\s)@([a-zA-Z0-9.]*)$/, (q) => {
  if (/\d/.test(q)) { const iso = resolveDay(q); return iso ? [dayItem(q, iso)] : [] }
  return DAY_WORDS.filter(([w, l]) => w.startsWith(q) || l.toLowerCase().startsWith(q)).map(([w, l]) => dayItem(l, resolveDay(w)!))
})

// `#` lists the tags already in use, so one tag isn't spelt three ways; a tag typed out in full needs no list
const tagList = (tags: () => string[]) => picker(/(?:^|\s)#(\p{L}[\p{L}\p{N}_-]*)$/u, (q) => tags()
  .filter((t) => t !== q && t.includes(q))
  .sort((a, b) => Number(!a.startsWith(q)) - Number(!b.startsWith(q)))
  .map((t) => ({ label: '#' + t, text: t + ' ' })))

/* A link pasted on its own comes in as [its page's title](link) when the Mac app's Clipboard already
   fetched that title (Stash.swift, title(for:)); otherwise, and in a browser, as the bare link.
   ponytail: no title fetch of its own here; the server would need the Mac app's guards against private hosts */
function pasteLink(e: ClipboardEvent, v: EditorView) {
  const url = e.clipboardData?.getData('text/plain').trim() ?? ''
  if (!/^https?:\/\/\S+$/.test(url) || e.clipboardData?.files.length) return false
  e.preventDefault()
  // onto selected words: they become the link
  if (!v.state.selection.main.empty && linkWords(v, linkTo(url)!)) return true
  const { from, to } = v.state.selection.main
  v.dispatch({ changes: { from, to, insert: url }, selection: { anchor: from + url.length } })
  void readClips().then((clips) => {
    const title = clips.find((c) => c.text.trim() === url && c.title)?.title?.replace(/[[\]\n]/g, ' ').trim()
    if (!title || v.state.sliceDoc(from, from + url.length) !== url) return
    const md = `[${title}](${url})`
    v.dispatch({ changes: { from, to: from + url.length, insert: md }, selection: { anchor: from + md.length } })
  })
  return true
}

interface Find { q: string, line?: number }
function foundIn(doc: Text, f: Find): ReturnType<typeof found> {
  if (f.line === undefined) return found(doc.toString(), f.q)
  if (f.line < 0 || f.line >= doc.lines) return { at: [], first: -1 }
  const l = doc.line(f.line + 1), from = l.from + l.text.length - plain(l.text).length
  return { at: from < l.to ? [[from, l.to]] : [], first: from }
}
export function Editor({ id, text, find, onChange, onLink, onTag, onDate, onMove, focusRef }: {
  id: string
  text: string
  /** the search it is shown for: its words are marked, and the best line scrolled to. Or a line of the text, from the Due page. A new object asks again. */
  find: Find | null
  onChange: (text: string) => void
  onLink: (title: string) => void
  onTag: (tag: string) => void
  onDate: (c: ChipClick) => void
  onMove: (m: LinesMove) => void
  focusRef?: React.MutableRefObject<((end?: boolean) => void) | null>
}) {
  const host = useRef<HTMLDivElement>(null)
  const view = useRef<EditorView | null>(null)
  // a change that came from the note is not written back to it
  const outside = useRef(false)
  const findRef = useRef(find)
  findRef.current = find
  const cb = useRef({ onChange, onLink, onTag, onDate, onMove })
  cb.current = { onChange, onLink, onTag, onDate, onMove }

  // one editor per note: its own undo history, never a neighbour's
  useEffect(() => {
    const v = new EditorView({
      parent: host.current!,
      state: EditorState.create({
        doc: text,
        extensions: [
          history(),
          keymap.of([...defaultKeymap, ...historyKeymap]),
          Prec.high(keymap.of([{ key: 'Enter', run: continueList }, { key: 'Tab', run: step(1), shift: step(-1) }, { key: 'Mod-b', run: bold }])),
          EditorView.lineWrapping,
          placeholder('Write…'),
          styling,
          foundMarks,
          dates,
          selectionBar((m) => cb.current.onMove(m)),
          dateList,
          tagList(() => [...new Set(live(getState().doc).flatMap((n) => factsOf(n).tags))]),
          linkList(() => linkTargets(id)),
          ...(mac ? [english(id, () => !outside.current)] : []),
          EditorView.contentAttributes.of({ 'aria-label': 'Note', spellcheck: 'true' }),
          EditorView.updateListener.of((u) => { if (u.docChanged && !outside.current) cb.current.onChange(u.state.doc.toString()) }),
          EditorView.domEventHandlers({
            // a picture pasted or dropped goes up to the server and lands as its own line
            paste: (e, v) => insertPictures(v, [...(e.clipboardData?.files ?? [])], e) || pasteLink(e, v),
            drop: (e, v) => insertPictures(v, [...(e.dataTransfer?.files ?? [])], e, v.posAtCoords({ x: e.clientX, y: e.clientY }) ?? undefined),
            mousedown: (e) => {
              if (e.button !== 0) return false // a right-click is for the menu
              const t = e.target as HTMLElement
              const link = t.closest('[data-link]')?.getAttribute('data-link')
              const tag = t.closest('[data-tag]')?.getAttribute('data-tag')
              const url = t.closest('[data-url]')?.getAttribute('data-url')
              if (url && (e.metaKey || e.ctrlKey || !view.current?.hasFocus)) { e.preventDefault(); window.open(url, '_blank', 'noreferrer'); return true }
              if (link && (e.metaKey || e.ctrlKey || !view.current?.hasFocus)) { e.preventDefault(); cb.current.onLink(link); return true }
              if (tag && (e.metaKey || e.ctrlKey)) { e.preventDefault(); cb.current.onTag(tag); return true }
              return false
            },
          }),
        ],
      }),
    })
    view.current = v
    const el = host.current!
    const chip = (e: Event) => cb.current.onDate((e as CustomEvent<ChipClick>).detail)
    // while the mouse still selects, the bar would jump along with it
    const down = () => el.classList.add('selecting'), up = () => el.classList.remove('selecting')
    el.addEventListener('chip', chip); v.contentDOM.addEventListener('mousedown', down); addEventListener('mouseup', up)
    if (focusRef) focusRef.current = (end?: boolean) => {
      v.focus()
      // opened by a search: the cursor goes to what was found
      const hit = findRef.current ? foundIn(v.state.doc, findRef.current).first : -1
      v.dispatch({ selection: { anchor: end ? v.state.doc.length : Math.max(0, hit) } })
    }
    return () => { el.removeEventListener('chip', chip); removeEventListener('mouseup', up); up(); v.destroy(); view.current = null }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id])

  // an edit from elsewhere (a box ticked in Tasks, a tag added above) reaches the open editor
  useEffect(() => {
    const v = view.current
    if (!v) return
    const was = v.state.doc.toString(), now = text.replace(/\r\n?/g, '\n')   // the editor's own line ends
    if (was === now) return
    outside.current = true
    try { v.dispatch({ changes: changed(was, now) }) } finally { outside.current = false }
  }, [text])

  useEffect(() => {
    const v = view.current
    if (!v) return
    const f = find ? foundIn(v.state.doc, find) : { at: [], first: -1 }
    v.dispatch({ effects: [findFx.of(f.at), ...(f.first >= 0 ? [EditorView.scrollIntoView(f.first, { y: 'nearest', yMargin: 160 })] : [])] })
  }, [id, find])

  // the whole empty space under the text is the editor: a click there lands at the end
  return (
    <div className="ed" onMouseDown={(e) => {
      if (e.target === e.currentTarget && view.current) { e.preventDefault(); view.current.focus(); view.current.dispatch({ selection: { anchor: view.current.state.doc.length } }) }
    }}><div ref={host} /></div>
  )
}
