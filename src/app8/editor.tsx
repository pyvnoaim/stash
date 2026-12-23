/**
 * The note editor: CodeMirror over plain markdown, styled as you type. Markers (`##`, `**`, `[[ ]]`,
 * `> `) step aside on every line but the one you are on; a checkbox is a real box; `@2026-12-04`
 * reads as a date chip until the cursor is inside it (a click on it changes the day); `@` lists days,
 * `#` your tags and `[[` your notes as you type; a pasted link comes in under its page's title.
 * The note's first line, its title, lives in its own field above this, so the text here is the rest.
 */
import { useEffect, useRef } from 'react'
import { EditorState, Prec, RangeSetBuilder, StateEffect, StateField, type Range } from '@codemirror/state'
import { Decoration, EditorView, ViewPlugin, WidgetType, keymap, placeholder, showTooltip, type DecorationSet, type ViewUpdate } from '@codemirror/view'
import { defaultKeymap, history, historyKeymap } from '@codemirror/commands'
import { resolveDay } from '../lib/notes.ts'
import { readClips } from './mac.ts'
import { bucket, dayLabel, factsOf, getState, live, titleOf, toast, uploadPicture } from './store.ts'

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
    const pick = document.createElement('input')
    pick.type = 'date'
    pick.value = this.iso
    pick.tabIndex = -1
    pick.setAttribute('aria-label', 'Change date')
    pick.onchange = () => {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(pick.value)) return
      const at = view.posAtDOM(s) + 1 // past the @
      if (view.state.sliceDoc(at, at + 10) === this.iso) view.dispatch({ changes: { from: at, to: at + 10, insert: pick.value } })
    }
    s.append(pick)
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

const hide = Decoration.replace({})
const mark = (cls: string, attrs?: Record<string, string>) => Decoration.mark({ class: cls, attributes: attrs })
const line = (cls: string) => Decoration.line({ class: cls })

function decorate(view: EditorView): DecorationSet {
  const out: Range<Decoration>[] = []
  const sel = view.state.selection
  /* without focus there is no line you are on: the idle cursor sits at the start of the text, and
     that line kept its markers showing while you only read the note */
  const ranges = view.hasFocus ? sel.ranges : []
  const active = new Set(ranges.map((r) => view.state.doc.lineAt(r.head).number))
  const cursorIn = (from: number, to: number) => ranges.some((r) => r.head >= from && r.head <= to)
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
        out.push(line('cm-task').range(ln.from))
        out.push(Decoration.replace({ widget: new Check(done, at) }).range(at, at + 6))
        if (done && ln.to > at + 6) out.push(mark('cm-done').range(at + 6, ln.to))
        body = task[0].length
      } else if (li) {
        const at = ln.from + li[1].length
        out.push(line('cm-li').range(ln.from))
        out.push(Decoration.replace({ widget: new Dot() }).range(at, at + 2))
        body = li[0].length
      } else if (quote) {
        out.push(line('cm-quote').range(ln.from))
        if (!on) out.push(hide.range(ln.from, ln.from + 2))
        body = 2
      }
      const inline = /\*\*([^*]+)\*\*|`([^`]+)`|\[\[([^\]]+)\]\]|(?<![\p{L}\p{N}])#(\p{L}[\p{L}\p{N}_-]*)|@(\d{4}-\d{2}-\d{2})(?: (\d{1,2}:\d{2})(?!\d))?|\[([^\]\n]+)\]\((https?:\/\/[^)\s]+)\)/gu
      for (const m of text.slice(body).matchAll(inline)) {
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
        else if (m[5] !== undefined) {
          if (!cursorIn(s, e)) out.push(Decoration.replace({ widget: new Chip(m[5], m[6], bucket(m[5]) === 'over' && !(task && task[2] !== ' ')) }).range(s, e))
        } else if (m[7] !== undefined) {
          // [title](https://…): the title as a link, its brackets and address out of sight off the line you are on
          if (!on) out.push(hide.range(s, s + 1))
          out.push(mark('cm-link', { 'data-url': m[8], title: m[8] }).range(s + 1, s + 1 + m[7].length))
          if (!on) out.push(hide.range(s + 1 + m[7].length, e))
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

const styling = ViewPlugin.fromClass(class {
  decorations: DecorationSet
  constructor(view: EditorView) { this.decorations = decorate(view) }
  update(u: ViewUpdate) { if (u.docChanged || u.viewportChanged || u.selectionSet || u.focusChanged) this.decorations = decorate(u.view) }
}, {
  decorations: (v) => v.decorations,
  // the cursor steps over a picture and a delete removes all of it, rather than eating its markdown a letter at a time
  provide: (p) => EditorView.atomicRanges.of((view) => view.plugin(p)?.decorations ?? Decoration.none),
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

const linkList = (titles: () => string[]) => picker(/\[\[([^\]\n]*)$/, (q) => titles().filter((t) => t.toLowerCase().includes(q))
  .sort((a, b) => Number(!a.toLowerCase().startsWith(q)) - Number(!b.toLowerCase().startsWith(q)))
  .map((t) => ({ label: t, text: t + ']]' })),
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

export function Editor({ id, text, onChange, onLink, onTag, focusRef }: {
  id: string
  text: string
  onChange: (text: string) => void
  onLink: (title: string) => void
  onTag: (tag: string) => void
  focusRef?: React.MutableRefObject<((end?: boolean) => void) | null>
}) {
  const host = useRef<HTMLDivElement>(null)
  const view = useRef<EditorView | null>(null)
  const cb = useRef({ onChange, onLink, onTag })
  cb.current = { onChange, onLink, onTag }

  // one editor per note: its own undo history, never a neighbour's
  useEffect(() => {
    const v = new EditorView({
      parent: host.current!,
      state: EditorState.create({
        doc: text,
        extensions: [
          history(),
          keymap.of([...defaultKeymap, ...historyKeymap]),
          Prec.high(keymap.of([{ key: 'Enter', run: continueList }])),
          EditorView.lineWrapping,
          placeholder('Write…'),
          styling,
          dates,
          dateList,
          tagList(() => [...new Set(live(getState().doc).flatMap((n) => factsOf(n).tags))]),
          linkList(() => [...new Map(live(getState().doc).filter((n) => n.id !== id).map(titleOf)
            .filter((t) => t && !t.includes(']')).map((t) => [t.toLowerCase(), t])).values()]),
          EditorView.contentAttributes.of({ 'aria-label': 'Note', spellcheck: 'true' }),
          EditorView.updateListener.of((u) => { if (u.docChanged) cb.current.onChange(u.state.doc.toString()) }),
          EditorView.domEventHandlers({
            // a picture pasted or dropped goes up to the server and lands as its own line
            paste: (e, v) => insertPictures(v, [...(e.clipboardData?.files ?? [])], e) || pasteLink(e, v),
            drop: (e, v) => insertPictures(v, [...(e.dataTransfer?.files ?? [])], e, v.posAtCoords({ x: e.clientX, y: e.clientY }) ?? undefined),
            mousedown: (e) => {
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
    if (focusRef) focusRef.current = (end?: boolean) => { v.focus(); v.dispatch({ selection: { anchor: end ? v.state.doc.length : 0 } }) }
    return () => { v.destroy(); view.current = null }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id])

  // an edit from elsewhere (a box ticked in Tasks, a tag added above) reaches the open editor
  useEffect(() => {
    const v = view.current
    if (v && v.state.doc.toString() !== text) v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: text } })
  }, [text])

  // the whole empty space under the text is the editor: a click there lands at the end
  return (
    <div className="ed" onMouseDown={(e) => {
      if (e.target === e.currentTarget && view.current) { e.preventDefault(); view.current.focus(); view.current.dispatch({ selection: { anchor: view.current.state.doc.length } }) }
    }}><div ref={host} /></div>
  )
}
