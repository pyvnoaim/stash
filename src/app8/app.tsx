import { memo, useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal, flushSync } from 'react-dom'
import {
  AlignLeft, AtSign, Bot as BotIcon, Check as Tick, CircleCheck, Inbox, CalendarDays, ChevronLeft, ChevronRight, ClipboardList, Code, Copy, SpellCheck2, ExternalLink, File as FileIcon, Image as ImageIcon, Link2, ListX, Lock, Palette, Phone, Pin, PinOff, CreditCard, Ellipsis, Eye, EyeOff, FileText, FolderPlus, Pencil, Plus, Folder, Hash, PanelLeft, Search, Settings2, Trash2, X, type LucideIcon,
} from 'lucide-react'
import { Editor, type ChipClick, type LinesMove } from './editor.tsx'
import * as core from '../lib/core.ts'
import { addDays } from '../lib/parse.ts'
import { mentionIn, resolveDay } from '../lib/notes.ts'
import { clearTicked, found, snippet } from '../lib/format.ts'
import { sending, signIn, unsent } from './sync.ts'
import { BotsSheet, useHasBots } from './bots.tsx'
import { appIcon, applyClip, clearClips, clipImage, copyClip, imageUrl, mac, onClips, onWriting, pinClip, readClips, readWriting, removeClip, thumbUrl, writingMode, type Clip, type WritingMode } from './mac.ts'
import { patterns, type Kept, drills, sameSentence } from '../lib/writing.ts'
import {
  addFolder, addTo, isTodo, moveLines, pathOf, homeless, undoBodies, placeFolder, sortFolders, addSub, addTag, FOLDER_COLORS, folderColor, folderColorKey, setFolderColor, setDone, duplicate, factsOf, flushDoc, purge, toast, TODAY, bucket, closeToast, reload, removeFolder, removeSub, renameFolder, updateSub, create, dayLabel, folderPath, getState, importDoc, readBackup, live, move,
  linkMention, relinkAll, remove, removeTag, restore, select, setBody, setDue, setQuery, setTitle, setUi, setView, tagsOf, titleOf,
  useStore, visibleNotes, type Doc, type Note, type State, type Sub,
} from './store.ts'

/* ---------- icons: Lucide, one outline set, the stroke matched to the text beside it ---------- */
const P = {
  notes: FileText, week: CalendarDays, folder: Folder, tag: Hash,
  subs: CreditCard, trash: Trash2, settings: Settings2, search: Search, side: PanelLeft, x: X, chev: ChevronRight,
} satisfies Record<string, LucideIcon>
const Icon = ({ d: I, size = 16, w = 1.5, style }: { d: LucideIcon, size?: number, w?: number, style?: React.CSSProperties }) => (
  <I size={size} strokeWidth={w} aria-hidden="true" style={style} />
)
const ago = (t: number) => {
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
/** One row of the note list. Memoised on the note itself: typing in one note redraws its row and
 *  no other, instead of every row in the list on every keystroke. */
/** A text with the words of the search marked in it. */
const Marked = ({ text, q }: { text: string, q: string }) => {
  let to = 0
  return <>{found(text, q).at.map(([a, b]) => { if (a < to) return null; const pre = text.slice(to, a); to = b; return <span key={a}>{pre}<mark>{text.slice(a, b)}</mark></span> })}{text.slice(to)}</>
}
const NoteRow = memo(function NoteRow({ n, on, act, folder, color, q = '' }: { n: Note, on: boolean, act: RowActions, folder?: string, color?: string, q?: string }) {
  const f = factsOf(n)
  // for a search, the line it was found on rather than the note's first
  const line = (q && snippet(textOf(n), q)) || f.preview
  const all = f.tasks.length + f.done
  return (
    <button type="button" draggable className={'item' + (on ? ' on' : '') + (n.done ? ' done' : '')}
      onClick={() => act.open(n.id)}
      onContextMenu={(e) => { e.preventDefault(); act.menu(n.id, e.clientX, e.clientY) }}
      onDragStart={(e) => { e.dataTransfer.setData('text/stash-note', n.id); e.dataTransfer.effectAllowed = 'move'; act.drag(n.id) }}
      onDragEnd={() => act.drag(null)}
    >
      <b className="nt"><Marked text={titleOf(n) || 'Untitled'} q={q} /></b>
      {line && <span className="np"><Marked text={line} q={q} /></span>}
      <span className="nm">
        {/* searching: the folder first and whole, it tells one todo from the next */}
        <span>{q && folder ? <><span className="nf"><Icon d={P.folder} size={13} style={{ color }} />{folder}</span> · {ago(n.edited)}</> : <>{ago(n.edited)}{folder && <> · <span className="nf"><Icon d={P.folder} size={13} style={{ color }} />{folder}</span></>}</>}</span>
        {all > 0 && !q && <span className="nbar" title={`${f.done} of ${all} done`}><span className="track"><i style={{ width: `${Math.round(f.done / all * 100)}%` }} /></span>{f.done}/{all}</span>}
      </span>
    </button>
  )
})
interface RowActions { add: (folder: string | null) => void, open: (id: string) => void, go: (id: string) => void, menu: (id: string, x: number, y: number) => void, drag: (id: string | null) => void }
const words = (s: string) => s.replace(/[#*[\]@>-]/g, ' ').split(/\s+/).filter(Boolean).length
/** the note's text without its title line */
const textOf = (n: Note) => { const i = n.body.indexOf('\n'); return i < 0 ? '' : n.body.slice(i + 1).replace(/^\n/, '') }

/* ---------- the sidebar: every folder, with the notes of the open one under it ---------- */
interface Node { addLabel?: string, note?: string, folder?: string, color?: string, add?: () => void, key: string, label: string, icon: LucideIcon | null, n?: number, on?: boolean, go?: () => void, mt?: boolean, drop?: string | null, head?: boolean, depth?: number, open?: boolean, todo?: string, kids?: Node[], both?: boolean }
/** A folder's notes in the sidebar's order: its todo and ideas, then the rest by title. */
const byPlace = (a: Note, b: Note) => {
  const at = (n: Note) => { const i = ['todo', 'ideas'].indexOf(titleOf(n).trim().toLowerCase()); return i < 0 ? 2 : i }
  return at(a) - at(b) || titleOf(a).localeCompare(titleOf(b))
}

// the Bots page, restored for an account without bots, hands back to Notes
const toNotes = () => setView({ kind: 'notes', folder: null, tag: null, only: 'inbox' })

/** Under the open folder, if it has a todo: type, Enter, and it is a bullet in it. The field stays for the next one. */
function TodoLine({ id, indent }: { id: string, indent: number }) {
  const [text, setText] = useState('')
  return (
    <label className="row todo" style={{ paddingLeft: indent }}>
      <Icon d={Plus} />
      <input aria-label="Add to todo" placeholder="Add to todo" value={text} onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.nativeEvent.isComposing && text.trim()) { addTo(id, text.trim()); setText('') }
          else if (e.key === 'Escape') { setText(''); e.currentTarget.blur() }
        }} />
    </label>
  )
}

function Sidebar({ s, off, dragging, act, cur, place, setPlace, into }: { place: string | null, setPlace: (p: string | null) => void, into: string | null, s: State, off: boolean, dragging: string | null, act: RowActions, cur?: string }) {
  const bots = useHasBots(s.auth)
  const [over, setOver] = useState<string | null>(null)
  // a folder being dragged, and which half of the row under it the drop would land beside
  const [fdrag, setFdrag] = useState<string | null>(null)
  const [after, setAfter] = useState(false)
  // the folder being named right now, and the one a right-click is about
  const [editing, setEditing] = useState<string | null>(null)
  const [fmenu, setFmenu] = useState<{ id: string, x: number, y: number } | null>(null)
  const v = s.view
  /* Every folder always shows, and one at a time has its notes under it: a click opens it and closes
     the last. It follows the note that is open, so a search or a link shows where its note lives.
     Finished notes are left out. */
  const notes = useMemo(() => live(s.doc).filter((n) => !n.done).sort(byPlace), [s.doc])
  const isHomeless = homeless(s.doc)
  const curNote = v.kind === 'notes' ? s.doc.notes.find((n) => n.id === cur) : undefined
  const home = !curNote ? null : isHomeless(curNote) ? 'inbox' : curNote.folder
  const searching = !!s.q.trim()
  // while a search is typed the open note changes with every letter: wait for it to end
  useEffect(() => { if (home && !searching) setPlace(home) }, [home, cur, searching, setPlace])
  /* A double-click renames a folder. Its first click closes the folder that was open, which can move
     another row under the pointer, so it is told by place and time and not by the row it ends on. */
  const tap = useRef<{ id: string, x: number, y: number, t: number } | null>(null)
  const toggle = (id: string) => setPlace(place === id ? null : id)
  // what is under a folder is always drawn, shut or open, so one can slide shut while the other opens
  const under = (id: string, list: Note[], depth: number, todo?: Note): Node => ({ key: 'g:' + id, label: '', icon: null, open: place === id, kids: [
    ...(todo ? [{ key: 't:' + todo.id, label: '', icon: null, todo: todo.id, depth }] : []),
    // an empty one still answers the click that opened it
    ...(list.length ? [] : [{ key: 'e:' + id, label: 'New note', icon: Plus, depth, go: () => act.add(id === 'inbox' ? null : id) }]),
    ...list.map((n) => ({ key: 'n:' + n.id, note: n.id, depth, label: titleOf(n) || 'Untitled', icon: P.notes, on: v.kind === 'notes' && cur === n.id, go: () => act.go(n.id) })),
  ] })
  const folders = (parent: string | null, depth = 0): Node[] => sortFolders(s.doc.folders.filter((f) => (f.parent ?? null) === parent)).flatMap((f) => {
    const own = notes.filter((n) => n.folder === f.id)
    const open = place === f.id
    return [
      { key: f.id, folder: f.id, color: folderColor(s.doc, f.id), label: f.name, icon: P.folder, drop: f.id, add: () => act.add(f.id), addLabel: `New note in ${f.name}`, n: own.length || undefined, open, on: home === f.id && !open, depth, go: () => toggle(f.id) },
      under(f.id, own, depth + 1, own.find(isTodo)), ...folders(f.id, depth + 1),
    ]
  })
  const inbox = notes.filter(isHomeless)
  const newFolder = (parent: string | null) => setEditing(addFolder(parent))
  const rows: Node[] = [
    { key: 'new', label: into ? `New in ${s.doc.folders.find((f) => f.id === into)?.name}` : 'New note', icon: Plus, both: true, go: () => act.add(into) },
    { key: 'folders', label: 'Folders', icon: null, head: true, mt: true, add: () => newFolder(null) },
    ...folders(null),
    { key: 'inbox', label: 'Inbox', icon: Inbox, mt: true, drop: null, n: inbox.length || undefined, open: place === 'inbox', on: home === 'inbox' && place !== 'inbox', go: () => toggle('inbox') },
    under('inbox', inbox, 1),
  ]
  const bottom: Node[] = [
    // what was copied on this Mac: only in the Mac app, where there is a clipboard to watch
    ...(mac ? [{ key: 'clips', label: 'Clipboard', icon: ClipboardList, on: v.kind === 'clips', go: () => setView({ kind: 'clips' }) }] : []),
    // the fixes kept from checking writing (⌥⌘E, or the pill while typing): Mac only, like the clipboard
    ...(mac ? [{ key: 'writing', label: 'Writing', icon: SpellCheck2, on: v.kind === 'writing', go: () => setView({ kind: 'writing' }) }] : []),
    // the owner's paper trading bots, on every device; the server answers only for that account
    ...(bots ? [{ key: 'bots', label: 'Bots', icon: BotIcon, on: v.kind === 'bots', go: () => setView({ kind: 'bots' }) }] : []),
    { key: 'subs', label: 'Subscriptions', icon: P.subs, on: v.kind === 'subs', go: () => setView({ kind: 'subs' }) },
    { key: 'trash', label: 'Trash', icon: P.trash, on: v.kind === 'trash', go: () => setView({ kind: 'trash' }) },
    { key: 'settings', label: 'Settings', icon: P.settings, on: v.kind === 'settings', go: () => setView({ kind: 'settings' }) },
  ]
  const row = (r: Node): React.ReactNode => {
    if (r.kids) return <div key={r.key} className={'kids' + (r.open ? ' open' : '')} inert={!r.open}><div>{r.kids.map(row)}</div></div>
    const droppable = dragging && r.drop !== undefined
    const slot = fdrag && r.folder && r.folder !== fdrag
    const Tag = (r.head ? 'div' : 'button') as 'button'
    // a small step in per level: the names need the width more than the tree does
    const indent = 22 + 16 * (r.depth ?? 0)
    if (r.todo) return <TodoLine key={r.key} id={r.todo} indent={indent} />
    return (
      <div key={r.key} className={'row' + (r.head ? ' label' : '') + (r.open ? ' opened' : '') + (r.mt ? ' gap' : '') + (r.both ? ' both' : '')}>
        {r.add && <button type="button" className="add" aria-label={r.addLabel ?? 'New folder'} title={r.addLabel ?? 'New folder'} onClick={r.add}><Icon d={Plus} size={14} w={1.75} /></button>}
        {r.folder && <button type="button" className={'add more' + (fmenu?.id === r.folder ? ' on' : '')} aria-label={`Rename, colour or delete ${r.label}`} title="Rename, colour, delete" aria-haspopup="menu"
          onMouseDown={(e) => { if (fmenu?.id === r.folder) e.stopPropagation() }}
          onClick={(e) => { const b = e.currentTarget.getBoundingClientRect(); setFmenu(fmenu?.id === r.folder ? null : { id: r.folder!, x: b.left, y: b.bottom + 4 }) }}><Icon d={Ellipsis} size={14} w={1.75} /></button>}
        {editing === r.key && r.folder ? (
          <>
          <Icon d={P.folder} style={{ flex: 'none', marginLeft: indent, color: r.color ?? 'var(--muted)' }} />
          <input
            className="rename" aria-label="Folder name" autoFocus defaultValue={r.label}
            onFocus={(e) => e.target.select()}
            onBlur={(e) => { renameFolder(r.folder!, e.target.value); setEditing(null) }}
            onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); else if (e.key === 'Escape') setEditing(null) }}
          />
          </>
        ) : (
        <Tag
          type={r.head ? undefined : 'button'} aria-expanded={r.open}
          onContextMenu={r.folder ? (e) => { e.preventDefault(); setFmenu({ id: r.folder!, x: e.clientX, y: e.clientY }) } : r.note ? (e) => { e.preventDefault(); act.go(r.note!); act.menu(r.note!, e.clientX, e.clientY) } : undefined}
          className={'nav' + (r.on ? ' on' : '') + (r.head ? ' head' : '') + (r.open ? ' open' : '') + (droppable && over === r.key ? ' drop' : '') + (slot && over === r.key ? (after ? ' put-after' : ' put-before') : '')}
          draggable={(!!r.folder || !!r.note) && !dragging}
          onDragStart={r.folder ? (e) => { e.dataTransfer.setData('text/stash-folder', r.folder!); e.dataTransfer.effectAllowed = 'move'; setFdrag(r.folder!) }
            : r.note ? (e) => { e.dataTransfer.setData('text/stash-note', r.note!); e.dataTransfer.effectAllowed = 'move'; act.drag(r.note!) } : undefined}
          onDragEnd={r.folder ? () => { setFdrag(null); setOver(null) } : r.note ? () => act.drag(null) : undefined}
          style={{ paddingLeft: indent }}
          onClick={(e) => {
            const was = tap.current
            tap.current = r.folder && e.detail ? { id: r.folder, x: e.clientX, y: e.clientY, t: e.timeStamp } : null
            if (was && e.detail && e.timeStamp - was.t < 400 && Math.hypot(e.clientX - was.x, e.clientY - was.y) < 6) { tap.current = null; setPlace(was.id); setEditing(was.id) }
            else r.go?.()
          }}
          onDragOver={droppable || slot ? (e) => {
            e.preventDefault(); setOver(r.key)
            if (slot) { const b = e.currentTarget.getBoundingClientRect(); setAfter(e.clientY > b.top + b.height / 2) }
          } : undefined}
          onDragLeave={droppable || slot ? () => setOver(null) : undefined}
          onDrop={droppable ? (e) => { e.preventDefault(); setOver(null); act.drag(null); move(e.dataTransfer.getData('text/stash-note'), r.drop ?? null) }
            : slot ? (e) => { e.preventDefault(); setOver(null); setFdrag(null); placeFolder(fdrag!, r.folder!, after) } : undefined}
        >
          {r.icon && <Icon d={r.icon} style={r.color ? { color: r.color } : undefined} />}
          <span className="one">{r.label}</span>
          {r.n !== undefined && <span className="n">{r.n}</span>}
        </Tag>
        )}
      </div>
    )
  }
  return (
    <nav aria-label="Sidebar" aria-hidden={off} className={'side scroll' + (off ? ' off' : '')}>
      {rows.map(row)}
      <div style={{ flex: 1, minHeight: 16 }} />
      {bottom.map((b) => row({ ...b, both: true }))}
      {fmenu && (() => {
        const f = s.doc.folders.find((x) => x.id === fmenu.id)
        if (!f) return null
        const shown = folderColorKey(s.doc, f.id)
        // out of the sidebar: a phone's drawer would cut it off at its edge
        return createPortal(
          <Menu at={fmenu} onClose={() => setFmenu(null)}>
            <button type="button" role="menuitem" onClick={() => { setEditing(f.id); setFmenu(null) }}><Icon d={Pencil} size={15} />Rename</button>
            {!f.parent && <button type="button" role="menuitem" onClick={() => { newFolder(f.id); setFmenu(null) }}><Icon d={FolderPlus} size={15} />New folder inside</button>}
            <hr />
            <div className="lab">Colour</div>
            <div className="swatches">
              <button type="button" role="menuitemradio" aria-checked={!shown} aria-label="No colour" title="No colour" className="sw none" onClick={() => { setFolderColor(f.id, f.parent ? 'none' : null); setFmenu(null) }} />
              {FOLDER_COLORS.map((c) => (
                <button key={c} type="button" role="menuitemradio" aria-checked={shown === c} aria-label={c[0].toUpperCase() + c.slice(1)} title={c[0].toUpperCase() + c.slice(1)} className="sw" style={{ background: `var(--f-${c})` }} onClick={() => { setFolderColor(f.id, c); setFmenu(null) }} />
              ))}
            </div>
            <hr />
            <button type="button" role="menuitem" className="del" onClick={() => { removeFolder(f.id); setFmenu(null) }}><Icon d={P.trash} size={15} />Delete folder</button>
          </Menu>, document.body)
      })()}
    </nav>
  )
}

function Rail({ s, off, act, into }: { into: string | null, s: State, off: boolean, act: RowActions }) {
  const bots = useHasBots(s.auth)
  const [pop, setPop] = useState<{ kind: 'inbox' | 'folders' | 'tags', x: number, y: number } | null>(null)
  // beside the icon it belongs to; the mousedown stops here, or the menu closes and the click opens it again
  const opens = (kind: 'inbox' | 'folders' | 'tags', label: string, d: LucideIcon, on: boolean) => (
    <button type="button" className={'icon' + (pop?.kind === kind || on ? ' on' : '')} aria-label={label} title={label} aria-haspopup="menu" 
      onMouseDown={(e) => { if (pop?.kind === kind) e.stopPropagation() }}
      onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setPop(pop?.kind === kind ? null : { kind, x: r.right + 8, y: r.top }) }}><Icon d={d} size={16} /></button>
  )
  const notes = live(s.doc).filter((n) => !n.done).sort(byPlace)
  const rows: { k: string, label: string, d?: LucideIcon, color?: string, depth?: number, go?: () => void }[] = []
  const put = (list: Note[], depth: number) => list.forEach((n) => rows.push({ k: n.id, label: titleOf(n) || 'Untitled', d: P.notes, depth, go: () => act.go(n.id) }))
  if (pop?.kind === 'inbox') put(notes.filter(homeless(s.doc)), 0)
  const walk = (parent: string | null, depth: number) => sortFolders(s.doc.folders.filter((f) => (f.parent ?? null) === parent)).forEach((f) => {
    rows.push({ k: f.id, label: f.name, d: P.folder, color: folderColor(s.doc, f.id), depth }); walk(f.id, depth + 1); put(notes.filter((n) => n.folder === f.id), depth + 1)
  })
  if (pop?.kind === 'folders') walk(null, 0)
  const v = s.view
  const btn = (label: string, d: LucideIcon, on: boolean, go: () => void) => (
    <button key={label} type="button" className={'icon both' + (on ? ' on' : '')} aria-label={label} title={label} onClick={() => { setPop(null); go() }}>
      <Icon d={d} size={16} />
    </button>
  )
  if (pop?.kind === 'tags') [...new Set(live(s.doc).flatMap((n) => factsOf(n).tags))].sort().forEach((t) => rows.push({ k: t, label: t, d: P.tag, go: () => setView({ kind: 'notes', folder: null, tag: t }) }))
  return (
    <nav aria-label="Sidebar" aria-hidden={off} className={'rail' + (off ? ' off' : '')}>
      {btn('New note', Plus, false, () => act.add(into))}
      <div style={{ height: 8 }} />
      {opens('inbox', 'Inbox', Inbox, v.kind === 'notes' && v.only === 'inbox')}
      {opens('folders', 'Folders', P.folder, v.kind === 'notes' && !!v.folder)}
      {opens('tags', 'Tags', P.tag, v.kind === 'notes' && !!v.tag)}
      <div style={{ flex: 1 }} />
      {mac && btn('Clipboard', ClipboardList, v.kind === 'clips', () => setView({ kind: 'clips' }))}
      {mac && btn('Writing', SpellCheck2, v.kind === 'writing', () => setView({ kind: 'writing' }))}
      {bots && btn('Bots', BotIcon, v.kind === 'bots', () => setView({ kind: 'bots' }))}
      {btn('Subscriptions', P.subs, v.kind === 'subs', () => setView({ kind: 'subs' }))}
      {btn('Trash', P.trash, v.kind === 'trash', () => setView({ kind: 'trash' }))}
      {btn('Settings', P.settings, v.kind === 'settings', () => setView({ kind: 'settings' }))}
      {pop && (
        <Menu at={pop} onClose={() => setPop(null)}>
          <div className="opts jump">
            {rows.map((r) => (r.go
              ? <button key={r.k} type="button" role="menuitem" style={{ paddingLeft: 8 + (r.depth ?? 0) * 14 }} onClick={() => { setPop(null); r.go!() }}>{r.d && <Icon d={r.d} size={15} />}<span className="one">{r.label}</span></button>
              : <div key={r.k} className="lab" style={{ paddingLeft: 8 + (r.depth ?? 0) * 14 }}><Icon d={r.d!} size={14} style={{ color: r.color }} />{r.label}</div>))}
            {!rows.length && <p className="muted" style={{ margin: 0, padding: '6px 8px', fontSize: 13 }}>Nothing here.</p>}
          </div>
        </Menu>
      )}
    </nav>
  )
}

/* ---------- a menu at the pointer, closed by any click elsewhere ---------- */
function Menu({ at, onClose, children }: { at: { x: number, y: number }, onClose: () => void, children: React.ReactNode }) {
  useEffect(() => {
    const close = () => onClose()
    addEventListener('mousedown', close); addEventListener('blur', close)
    return () => { removeEventListener('mousedown', close); removeEventListener('blur', close) }
  }, [onClose])
  // kept on screen: measured once drawn, then nudged in from the right and bottom edges
  const ref = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState(at)
  useLayoutEffect(() => {
    const r = ref.current!.getBoundingClientRect()
    setPos({ x: Math.max(8, Math.min(at.x, innerWidth - r.width - 8)), y: Math.max(8, Math.min(at.y, innerHeight - r.height - 8)) })
  }, [at])
  return <div ref={ref} className="menu" role="menu" style={{ left: pos.x, top: pos.y }} onMouseDown={(e) => e.stopPropagation()}>{children}</div>
}

/** Every folder in the sidebar's order, each sub-folder under its parent, with a field to find one. */
function FolderList({ s, id, onDone, onEscape }: { s: State, id: string, onDone: () => void, onEscape?: () => void }) {
  const here = s.doc.notes.find((n) => n.id === id)?.folder ?? null
  const [q, setQ] = useState('')
  const rows: { id: string | null, name: string, depth: number }[] = [{ id: null, name: 'No folder', depth: 0 }]
  const walk = (parent: string | null, depth: number) => sortFolders(s.doc.folders.filter((f) => (f.parent ?? null) === parent)).forEach((f) => { rows.push({ id: f.id, name: f.name, depth }); walk(f.id, depth + 1) })
  walk(null, 0)
  const shown = q.trim() ? rows.filter((f) => f.name.toLowerCase().includes(q.trim().toLowerCase())).map((f) => ({ ...f, name: folderPath(s.doc, f.id), depth: 0 })) : rows
  // the three folders used last: those of the notes edited last
  // ponytail: sorts every note per open; keep a recent list in the doc if it ever shows
  const recent = q.trim() ? [] : [...new Set(live(s.doc).toSorted((a, b) => b.edited - a.edited).map((n) => n.folder).filter((f): f is string => !!f))].slice(0, 3)
  const pick = (folder: string | null) => { move(id, folder); onDone() }
  const item = (f: { id: string | null, name: string, depth: number }) => (
    <button key={f.id ?? 'none'} type="button" role="menuitemradio" aria-checked={f.id === here} style={{ paddingLeft: 8 + f.depth * 14 }} onClick={() => pick(f.id)}>
      <Icon d={P.folder} size={15} style={{ color: folderColor(s.doc, f.id) }} /><span className="one">{f.name}</span>{f.id === here && <Icon d={Tick} size={14} style={{ marginLeft: 'auto' }} />}
    </button>
  )
  return (
    <>
      <input className="find" autoFocus placeholder="Folder…" aria-label="Move to folder" value={q} onChange={(e) => setQ(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Escape') { setQ(''); (onEscape ?? onDone)() } if (e.key === 'Enter' && q.trim() && shown[0]) pick(shown[0].id) }} />
      <div className="opts">
        {recent.length > 0 && <><div className="lab">Recent</div>{recent.map((f) => item({ id: f, name: folderPath(s.doc, f), depth: 0 }))}<hr /><div className="lab">All folders</div></>}
        {shown.map(item)}
        {!shown.length && <p className="muted" style={{ padding: '6px 8px', fontSize: 13, margin: 0 }}>No folder by that name</p>}
      </div>
    </>
  )
}

/** Every other note by where it is, for lines on their way there: this folder's first, and todo and ideas before the rest. */
function NotePick({ s, not, onPick, onClose }: { s: State, not: Note, onPick: (id: string) => void, onClose: () => void }) {
  const [q, setQ] = useState('')
  const all = useMemo(() => {
    const rank = (n: Note) => (n.folder === not.folder ? 0 : 2) + (['todo', 'ideas'].includes(titleOf(n).toLowerCase()) ? 0 : 1)
    return live(s.doc).filter((n) => !n.done && n.id !== not.id)
      .sort((a, b) => rank(a) - rank(b) || folderPath(s.doc, a.folder).localeCompare(folderPath(s.doc, b.folder)) || byPlace(a, b))
      .map((n) => ({ id: n.id, folder: n.folder, path: pathOf(s.doc, n) }))
  }, [s.doc, not.id, not.folder])
  const words = q.toLowerCase().split(/\s+/).filter(Boolean)
  const shown = all.filter((n) => words.every((w) => n.path.toLowerCase().includes(w)))
  const pick = (id: string) => { onClose(); onPick(id) }
  return (
    <>
      <input className="find" autoFocus placeholder="Move to…" aria-label="Move to note" value={q} onChange={(e) => setQ(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Escape') onClose(); if (e.key === 'Enter' && shown[0]) { e.preventDefault(); pick(shown[0].id) } }} />
      <div className="opts">
        {shown.map((n) => <button key={n.id} type="button" role="menuitem" onClick={() => pick(n.id)}><Icon d={P.notes} size={15} style={{ color: folderColor(s.doc, n.folder), flex: 'none' }} /><span className="one">{n.path}</span></button>)}
        {!shown.length && <p className="muted" style={{ margin: 0, padding: '6px 8px', fontSize: 13 }}>No note by that name.</p>}
      </div>
    </>
  )
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']
/** A typed day: what `@` takes in a note (fri, tomorrow, 2w, 3.1) and "3 jan". */
function parseDay(q: string) {
  const w = q.trim().toLowerCase().replace(/^next week$/, 'nextweek')
  const m = w.match(/^(\d{1,2})\.?\s*([a-z]{3})[a-z]*$/)
  return resolveDay(m && MONTHS.includes(m[2]) ? `${m[1]}.${MONTHS.indexOf(m[2]) + 1}` : w, TODAY())
}
const short = (iso: string, o: Intl.DateTimeFormatOptions) => new Date(iso + 'T12:00:00').toLocaleDateString(undefined, o)
/** Picks a day: type one, take a common one, or click it on the month. */
function DatePop({ at, value, onPick, onClose }: { at: { x: number, y: number }, value: string | null, onPick: (d: string | null) => void, onClose: () => void }) {
  const today = TODAY()
  const [q, setQ] = useState('')
  const [month, setMonth] = useState(((value && resolveDay(value)) || today).slice(0, 7))
  const typed = q.trim() ? parseDay(q) : null
  const pick = (d: string | null) => { onPick(d); onClose() }
  const first = new Date(month + '-01T12:00:00')
  const lead = (first.getDay() + 6) % 7
  // always six weeks: the box keeps its height from month to month
  const days = Array.from({ length: 42 }, (_, i) => { const d = new Date(first); d.setDate(1 - lead + i); return d.toISOString().slice(0, 10) })
  const step = (n: number) => { const d = new Date(first); d.setMonth(d.getMonth() + n); setMonth(d.toISOString().slice(0, 7)) }
  const named = (d: string) => short(d, { weekday: 'short', day: 'numeric', month: 'short', year: d.slice(0, 4) === today.slice(0, 4) ? undefined : 'numeric' })
  const quick: [string, string][] = [['Today', today], ['Tomorrow', resolveDay('tomorrow', today)!], ['Next week', resolveDay('nextweek', today)!]]
  return (
    <Menu at={at} onClose={onClose}>
      <div className="dpop" onKeyDown={(e) => { if (e.key === 'Escape') onClose() }}>
        {/* what was typed is answered in the field and marked on the month, so nothing under it moves */}
        <div className="dtype">
          <input className="find" autoFocus placeholder="fri, 3 jan, 2w…" aria-label="Type a day" value={q}
            onChange={(e) => { setQ(e.target.value); const d = parseDay(e.target.value); if (d) setMonth(d.slice(0, 7)) }}
            onKeyDown={(e) => { if (e.key === 'Enter' && typed) pick(typed) }} />
          {q.trim() && <span role="status">{typed ? named(typed) : 'No such day'}</span>}
        </div>
        {quick.map(([label, d]) => <button key={label} type="button" className={d === value ? 'cur' : ''} onClick={() => pick(d)}>{label}<span className="muted" style={{ marginLeft: 'auto', fontSize: 13 }}>{named(d)}</span></button>)}
        <hr />
        {/* the cursor stays in the field while the month is turned */}
        <div className="dhead" onMouseDown={(e) => e.preventDefault()}>
          <button type="button" className="dmonth" title="Back to this month" onClick={() => setMonth(today.slice(0, 7))}>{short(month + '-01', { month: 'long', year: 'numeric' })}</button>
          <button type="button" className="icon" aria-label="Previous month" onClick={() => step(-1)}><Icon d={ChevronLeft} size={15} /></button>
          <button type="button" className="icon" aria-label="Next month" onClick={() => step(1)}><Icon d={ChevronRight} size={15} /></button>
        </div>
        <div className="dgrid">
          {['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'].map((d) => <span key={d}>{d}</span>)}
          {days.map((d) => (
            <button key={d} type="button" onClick={() => pick(d)}
              className={(d.slice(0, 7) !== month ? 'out' : '') + (d < today ? ' past' : '') + (d === today ? ' now' : '') + (d === (typed ?? value) ? ' on' : '')}>{+d.slice(8)}</button>
          ))}
        </div>
        {value && <><hr /><button type="button" className="del" onClick={() => pick(null)}><Icon d={P.x} size={15} />No date</button></>}
      </div>
    </Menu>
  )
}

/* ---------- a right-click on a note: link, duplicate, move, delete ---------- */
function NoteMenu({ s, at, id, onClose }: { s: State, at: { x: number, y: number }, id: string, onClose: () => void }) {
  const note = s.doc.notes.find((n) => n.id === id)
  const here = note?.folder ?? null
  const [fly, setFly] = useState(false)
  // beside the menu, on the left when there is no room on the right; kept inside the window
  const flyRef = useRef<HTMLDivElement>(null)
  const [flyPos, setFlyPos] = useState<{ left: boolean, dy: number }>({ left: false, dy: 0 })
  useLayoutEffect(() => {
    if (!fly || !flyRef.current) return
    const r = flyRef.current.getBoundingClientRect()
    setFlyPos((p) => ({ left: p.left || r.right > innerWidth - 8, dy: Math.min(p.dy, innerHeight - 8 - (r.bottom - p.dy)) }))
  }, [fly])
  const close = () => { setFly(false); setFlyPos({ left: false, dy: 0 }) }
  return (
    <Menu at={at} onClose={onClose}>
      <button type="button" role="menuitem" onMouseEnter={close} onClick={() => { void navigator.clipboard?.writeText(`[[${titleOf(note!) || 'Untitled'}]]`); toast('Link copied'); onClose() }}><Icon d={Link2} size={15} />Copy link</button>
      <button type="button" role="menuitem" onMouseEnter={close} onClick={() => { duplicate(id); onClose() }}><Icon d={Copy} size={15} />Duplicate</button>
      <hr />
      <div className="sub">
        <button type="button" role="menuitem" aria-haspopup="menu" aria-expanded={fly} className={fly ? 'on' : ''} onMouseEnter={() => setFly(true)} onClick={() => setFly(true)}>
          <Icon d={P.folder} size={15} style={{ color: folderColor(s.doc, here) }} />Move to
          <span className="muted one" style={{ marginLeft: 'auto', fontSize: 13 }}>{here ? s.doc.folders.find((f) => f.id === here)?.name : ''}</span><Icon d={ChevronRight} size={13} />
        </button>
        {fly && (
          <div ref={flyRef} className={'menu fly' + (flyPos.left ? ' left' : '')} role="menu" style={{ top: -4 + flyPos.dy }}>
            <FolderList s={s} id={id} onDone={onClose} onEscape={close} />
          </div>
        )}
      </div>
      <hr />
      <button type="button" role="menuitem" className="del" onMouseEnter={close} onClick={() => { remove(id); onClose() }}><Icon d={P.trash} size={15} />Delete note</button>
    </Menu>
  )
}

/* ---------- a box over the page ---------- */
/** A modal in the browser's own top layer; a click beside it, or Esc, closes it. */
function Dialog({ label, className, onClose, children }: { label: string, className: string, onClose: () => void, children: React.ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null)
  // showModal puts the cursor on the first button; where there is something to write, it belongs there
  useEffect(() => { ref.current?.showModal(); ref.current?.querySelector('textarea')?.focus() }, [])
  return <dialog ref={ref} aria-label={label} className={'dlg ' + className} onClose={onClose} onMouseDown={(e) => {
    // the box's own padding is the dialog too: outside is by where, not by what
    const r = e.currentTarget.getBoundingClientRect()
    if (e.target === e.currentTarget && (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom)) onClose()
  }}>{children}</dialog>
}

/* ---------- a note's older versions, from the server ---------- */
function HistoryBox({ note, onClose }: { note: Note, onClose: () => void }) {
  const [list, setList] = useState<{ seq: number, ts: number }[] | null>(null)
  const [at, setAt] = useState<{ seq: number, body: string } | null>(null)
  const [failed, setFailed] = useState(false)
  const get = async (q: string) => {
    const r = await fetch(`/api/history?note=${encodeURIComponent(note.id)}${q}`, { cache: 'no-store' })
    if (!r.ok) throw new Error(String(r.status))
    return r.json()
  }
  const asked = useRef(0)
  const open = (seq: number) => { asked.current = seq; void get('&seq=' + seq).then((v: { body: string }) => { if (asked.current === seq) { setAt({ seq, body: v.body }); setFailed(false) } }, () => setFailed(true)) }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { void get('').then((v: { versions: { seq: number, ts: number }[] }) => { setList(v.versions); if (v.versions[0]) open(v.versions[0].seq) }, () => setFailed(true)) }, [note.id])
  const same = at?.body === note.body
  const back = () => {
    const was = note.body
    setBody(note.id, at!.body)
    toast('Older version restored', undoBodies(new Map([[note.id, [was, at!.body]]])))
    onClose()
  }
  return (
    <Dialog label="History" className="hist" onClose={onClose}>
      <div className="hist-list scroll">
        <b>History</b>
        {list?.map((v) => <button key={v.seq} type="button" aria-pressed={v.seq === at?.seq} onClick={() => open(v.seq)}>{new Date(v.ts).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</button>)}
      </div>
      <div className="hist-text">
        <pre className="scroll">{failed ? 'The server is not answering. History needs a connection.' : list && !list.length ? 'No older versions yet.' : at?.body.replace(/^# /, '')}</pre>
        <div className="nb-foot"><button type="button" className="btn" onClick={onClose}>Close</button><button type="button" className="btn primary" disabled={!at || same} onClick={back}>{same ? 'This is the note now' : 'Restore this version'}</button></div>
      </div>
    </Dialog>
  )
}

/* ---------- the open note ---------- */
function NoteSheet({ s, note, find, focusRef, onBack }: { s: State, note: Note, find: { q: string } | null, focusRef: React.MutableRefObject<((end?: boolean) => void) | null>, onBack?: () => void }) {
  const [draft, setDraft] = useState('')
  const [tagging, setTagging] = useState(false)
  const [hist, setHist] = useState(false)
  const [chip, setChip] = useState<ChipClick | null>(null)
  const [moving, setMoving] = useState<LinesMove | null>(null)
  const [pop, setPop] = useState<{ kind: 'date' | 'folder', x: number, y: number } | null>(null)
  const openPop = (kind: 'date' | 'folder', e: React.MouseEvent) => { const r = e.currentTarget.getBoundingClientRect(); setPop(pop?.kind === kind ? null : { kind, x: r.left, y: r.bottom + 6 }) }
  const due = note.due
  const tags = tagsOf(note.body)
  const title = titleOf(note)
  const back = live(s.doc).filter((n) => n.id !== note.id && factsOf(n).links.includes(title.toLowerCase()))
  // notes that name this one without linking it; 10 at first, the rest one click away
  const [allMentions, setAllMentions] = useState(false)
  // ponytail: scans every note on each edit, the cheap includes() first; index words if it ever lags
  const mentions = useMemo(() => live(s.doc).filter((n) => n.id !== note.id && !back.includes(n) && factsOf(n).lower.includes(title.toLowerCase()) && mentionIn(n.body, title)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [s.doc, note.id, title])
  useEffect(() => setAllMentions(false), [note.id])
  /* the title as it was when you started typing in it: leaving the field renames its links. Also when
     the sheet goes away with the field still focused (⌘N opens another note): React sends no blur then */
  const count = words(textOf(note))
  const ticked = useMemo(() => clearTicked(note.body), [note.body])
  const titleWas = useRef<string | null>(null)
  const titleNow = useRef(title)
  titleNow.current = title
  const relinkNow = () => { if (titleWas.current !== null) relinkAll(note.id, titleWas.current, titleNow.current); titleWas.current = null }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => relinkNow, [note.id])
  const openLink = (t: string) => {
    const hit = live(s.doc).find((n) => titleOf(n).toLowerCase() === t.toLowerCase())
    if (hit) select(hit.id); else create(t)
  }
  return (
    <article className="sheet note" aria-label="Note">
      <div className="sheet-scroll scroll">
        <div className="measure">
          {onBack && <button type="button" className="back" onClick={onBack}><Icon d={ChevronLeft} size={16} w={1.75} />Notes</button>}
          {/* a textarea so a long title wraps instead of being cut; it stays one line of text */}
          <textarea
            className="title" aria-label="Title" placeholder="Untitled" rows={1}
            // the line as typed: the trimmed title would eat the space between two words
            value={note.body.split('\n', 1)[0].replace(/^#(\s|$)/, '')}
            onChange={(e) => setTitle(note.id, e.target.value.replace(/\s*\n\s*/g, ' '))}
            onFocus={() => { titleWas.current = title }}
            onBlur={relinkNow}
            onKeyDown={(e) => {
              const atEnd = e.currentTarget.selectionStart === e.currentTarget.value.length
              if (e.key === 'Enter' || (e.key === 'ArrowDown' && atEnd)) { e.preventDefault(); focusRef.current?.() }
            }}
          />
          {/* the mousedown stops at the chip whose menu is open, or the menu closes and the click opens it again */}
          <div className="props" onMouseDown={(e) => { if (pop && (e.target as HTMLElement).closest('.pc[aria-expanded="true"]')) e.nativeEvent.stopPropagation() }}>
            {/* only on a note that is done (Claude can finish one): it is out of the sidebar, and this puts it back */}
            {note.done && (
              <button type="button" className="pc has" title="Not done: back in the sidebar" onClick={() => setDone(note.id, false)}>
                <Icon d={CircleCheck} size={14} />
                <span>Done</span>
              </button>
            )}
            <button type="button" className={'pc' + (note.folder ? ' has' : '')} aria-haspopup="menu" aria-expanded={pop?.kind === 'folder'} onClick={(e) => openPop('folder', e)}>
              <Icon d={P.folder} size={14} style={{ color: folderColor(s.doc, note.folder) }} />
              <span>{folderPath(s.doc, note.folder)}</span>
            </button>
            <button type="button" className={'pc' + (due ? (bucket(due) === 'over' ? ' has late' : ' has') : '')} aria-haspopup="menu" aria-expanded={pop?.kind === 'date'} onClick={(e) => openPop('date', e)}>
              <Icon d={P.week} size={14} />
              <span>{due ? dayLabel(due) : 'Date'}</span>
            </button>
            {pop?.kind === 'date' && <DatePop at={pop} value={due} onPick={(d) => setDue(note.id, d)} onClose={() => setPop(null)} />}
            {pop?.kind === 'folder' && <Menu at={pop} onClose={() => setPop(null)}><div style={{ width: 240 }}><FolderList s={s} id={note.id} onDone={() => setPop(null)} /></div></Menu>}
            {tags.map((t) => (
              <span key={t} className="tagx">
                <button type="button" className="name" onClick={() => setView({ kind: 'notes', folder: null, tag: t })}>#{t}</button>
                <button type="button" className="del" aria-label={'Remove #' + t} onClick={() => removeTag(note.id, t)}><Icon d={P.x} size={9} w={2.5} /></button>
              </span>
            ))}
            {/* a button like its neighbours until it is wanted: a field's text sits a pixel off beside them, up or down by browser */}
            {tagging ? (
              <label className="pc">
                <Icon d={P.tag} size={14} />
                <input
                  className="tagin" autoFocus aria-label="Add a tag" value={draft}
                  onChange={(e) => setDraft(e.target.value)} onBlur={() => setTagging(false)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); if (draft.trim()) { addTag(note.id, draft); setDraft('') } else setTagging(false) }
                    else if (e.key === 'Escape') { setDraft(''); setTagging(false) }
                  }}
                />
              </label>
            ) : <button type="button" className="pc" aria-label="Add a tag" onClick={() => setTagging(true)}><Icon d={P.tag} size={14} /><span>{draft || 'Tag'}</span></button>}
            {ticked.n > 0 && <button type="button" className="pc" onClick={() => {
              const was = note.body
              setBody(note.id, ticked.text)
              toast(`Cleared ${ticked.n} ticked`, undoBodies(new Map([[note.id, [was, ticked.text]]])))
            }}><Icon d={ListX} size={14} /><span>Clear {ticked.n} ticked</span></button>}
          </div>
          <Editor
            id={note.id}
            text={textOf(note)}
            find={find}
            onChange={(t) => setBody(note.id, `# ${title}\n\n${t}`)}
            onLink={openLink}
            onTag={(t) => setView({ kind: 'notes', folder: null, tag: t })}
            onDate={setChip}
            onMove={setMoving}
            focusRef={focusRef}
          />
          {chip && <DatePop at={chip} value={chip.value} onPick={chip.pick} onClose={() => setChip(null)} />}
          {moving && <Menu at={moving} onClose={() => setMoving(null)}><div style={{ width: 280 }}><NotePick s={s} not={note} onClose={() => setMoving(null)} onPick={(to) => {
            const was = getState().doc.notes.find((n) => n.id === note.id)!.body
            if (moving.cut()) moveLines(note.id, was, to, moving.text); else toast('The text changed, so nothing was moved')
          }} /></div></Menu>}
        </div>
        {/* outside the text's measure: the info row spans the sheet, its halves in the corners */}
        <footer className="nfoot">
          {back.length > 0 && (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px 12px', alignItems: 'baseline' }}>
              <span>Linked from</span>
              {back.map((b) => <button key={b.id} type="button" className="lnk" onClick={() => select(b.id)}>{titleOf(b)}</button>)}
            </div>
          )}
          {mentions.length > 0 && (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px 12px', alignItems: 'baseline' }}>
              <span>Mentioned in</span>
              {(allMentions ? mentions : mentions.slice(0, 10)).map((m) => (
                <span key={m.id} className="mention">
                  <button type="button" className="lnk" onClick={() => select(m.id)}>{titleOf(m) || 'Untitled'}</button>
                  <button type="button" className="mlink" onClick={() => linkMention(m.id, title)} aria-label={`Link from ${titleOf(m) || 'Untitled'}`}>Link</button>
                </span>
              ))}
              {!allMentions && mentions.length > 10 && <button type="button" className="lnk" onClick={() => setAllMentions(true)}>Show all {mentions.length}</button>}
            </div>
          )}
          <div className="nfoot-row">
            <span>Edited {ago(note.edited).replace(/^(Just|Yesterday)/, (w) => w.toLowerCase())} · <button type="button" className="lnk" onClick={() => setHist(true)}>History</button> · Created {new Date(note.created).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })}</span>
            {count > 0 && <span>{count} {count === 1 ? 'word' : 'words'}</span>}
          </div>
        </footer>
      </div>
      {hist && <HistoryBox note={note} onClose={() => setHist(false)} />}
    </article>
  )
}

/* ---------- the clipboard: newest first, by day, on this Mac only ---------- */
type ClipKind = 'text' | 'code' | 'link' | 'email' | 'phone' | 'color' | 'image' | 'file'
/** What a copied text is, read off its shape: a colour, an address, a number, code, or just text. */
const kinds = new WeakMap<Clip, ClipKind>()
function kindOf(c: Clip): ClipKind {
  const k = kinds.get(c) ?? readKind(c)
  kinds.set(c, k)
  return k
}
function readKind(c: Clip): ClipKind {
  if (c.kind !== 'text') return c.kind
  const s = c.text.trim()
  if (/^(#[0-9a-f]{3}|#[0-9a-f]{4}|#[0-9a-f]{6}|#[0-9a-f]{8}|(rgba?|hsla?|oklch|oklab)\([^)]{3,60}\))$/i.test(s)) return 'color'
  if (/^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(s)) return 'email'
  // a date or a time is not a phone number, however many digits it has
  if (/^\+?[\d\s()./-]{7,20}$/.test(s) && (s.match(/\d/g) ?? []).length >= 7 && !/^\d{1,4}[./-]\d{1,2}[./-]\d{1,4}$/.test(s)) return 'phone'
  const lines = s.split('\n')
  if (lines.length >= 2 && lines.filter((l) => /[{};]\s*$|^\s{2,}\S|=>|^\s*(const|let|var|function|import|export|def|class|return|if|for)\b|<\/?[a-z][\w-]*[\s>]/.test(l)).length >= Math.min(2, lines.length)) return 'code'
  return 'text'
}
const CLIP_ICON: Record<ClipKind, LucideIcon> = { text: AlignLeft, code: Code, link: Link2, email: AtSign, phone: Phone, color: Palette, image: ImageIcon, file: FileIcon }
const FILTERS = [['all', 'All'], ['text', 'Text'], ['link', 'Links'], ['image', 'Pictures'], ['file', 'Files']] as const
const filterOf = (k: ClipKind) => (k === 'link' ? 'link' : k === 'image' ? 'image' : k === 'file' ? 'file' : 'text')

function AppIcon({ bundle, size = 16 }: { bundle?: string | null, size?: number }) {
  const [src, setSrc] = useState<string | null>(null)
  useEffect(() => {
    setSrc(null)
    if (!bundle) return
    let live = true
    void appIcon(bundle).then((x) => { if (live) setSrc(x) })
    return () => { live = false }
  }, [bundle])
  return src ? <img src={src} alt="" width={size} height={size} style={{ flex: 'none' }} /> : null
}

/** One sentence of yours that was wrong, to type again right: fixing from memory is what ends a habit. */
function Practice({ list }: { list: ReturnType<typeof drills> }) {
  const [i, setI] = useState(0)
  const [text, setText] = useState('')
  const [right, setRight] = useState<boolean | null>(null)
  const d = list[i % list.length]
  const next = () => { setI(i + 1); setText(''); setRight(null) }
  return (
    <section className="wr-sec">
      <h2>Practice{list.length > 1 && ` · ${(i % list.length) + 1} of ${list.length}`}</h2>
      <form className="wr-drill" onSubmit={(e) => { e.preventDefault(); if (right === null) setRight(sameSentence(text, d.fixed)); else next() }}>
        <small className="muted">You wrote</small>
        <span>{d.sentence}</span>
        <input key={i} autoFocus={i > 0} aria-label="The sentence, written right" placeholder="Write it right" value={text} readOnly={right !== null} onChange={(e) => setText(e.target.value)} />
        {right !== null && <>
          <small className="muted">{right ? 'Right.' : text.trim() ? 'Close. A native would write' : 'A native would write'}</small>
          {!right && <b>{d.fixed}</b>}
          {d.why.map((w) => <small key={w} className="muted">{w}</small>)}
        </>}
        <div className="wr-go">
          <button type="submit" className="btn">{right === null ? (text.trim() ? 'Check' : 'Show it') : 'Next'}</button>
          {right === null && <button type="button" className="btn" onClick={next}>Skip</button>}
        </div>
      </form>
    </section>
  )
}
/** Writing: the fixes made, as practice, as habits (most often first) and as a list, newest first. */
function WritingSheet() {
  const [kept, setKept] = useState<Kept[] | null>(null)
  useEffect(() => {
    const load = () => void readWriting().then(setKept)
    load()
    return onWriting(load)
  }, [])
  const [mode, setMode] = useState<WritingMode | null>(null)
  useEffect(() => { void writingMode().then(setMode) }, [])
  const list = kept ?? []
  const week = list.filter((k) => Date.now() - k.date < 7 * 864e5).length
  const habits = patterns(list)
  const practice = useMemo(() => drills(kept ?? []), [kept]) 
  const when = (t: number) => {
    const d = new Date(t), now = new Date()
    const time = d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })
    return d.toDateString() === now.toDateString() ? time : d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' }) + ', ' + time
  }
  return (
    <section className="sheet" aria-label="Writing"><div className="sheet-scroll scroll"><div className="tasks">
      <div className="wr-head">
        <div><h1>Writing</h1><p className="muted" style={{ margin: '6px 0 0' }}>{mode === 'off' ? 'Stash does not check your English while you type' : mode === 'quiet' ? 'Stash checks your English while you type, without showing anything' : 'Stash checks your English as you type'}{mode === 'off' ? ', only' : ', or'} when you press <kbd className="cap">⌥⌘E</kbd>. What you fix, and mistakes you sent, show up here and come back as practice.</p>
          {mode === 'off' && <button type="button" className="btn" style={{ marginTop: 12 }} onClick={() => void writingMode('quiet').then(setMode)}>Check quietly</button>}</div>
        {week > 0 && <span className="muted" style={{ fontSize: 13 }}>{week} this week</span>}
      </div>
      {practice.length > 0 && <Practice list={practice} />}
      {habits.length > 0 && (
        <section className="wr-sec">
          <h2>Your patterns</h2>
          <div className="wr-habits">{habits.map((h) => (
            <div key={h.rule} className="wr-habit"><b>{h.rule}</b><small className="muted">{h.count} times</small><small className="muted">{h.reason}</small></div>
          ))}</div>
        </section>
      )}
      <section className="wr-sec">
        <h2>Recent</h2>
        {kept && !list.length && <p className="muted">Nothing here yet. Write something in English in any app.</p>}
        {list.slice(0, 100).map((k) => (
          <div key={k.id} className="wr-row">
            <span><s className="muted">{k.from}</s> → <b>{k.to}</b></span>
            <small className="muted">{k.reason}</small>
            <small className="muted wr-meta"><AppIcon bundle={k.bundle} size={12} />{k.app ?? 'Unknown app'} · {when(k.date)}</small>
          </div>
        ))}
      </section>
    </div></div></section>
  )
}

const copyBack = async (c: Clip) => { toast(await copyClip(c.id) ? (c.kind === 'image' ? 'Picture copied' : 'Copied') : c.kind === 'file' ? `Not copied: ${c.paths ? 'one of these files' : 'the file'} was moved or deleted` : 'Not copied: it is no longer there') }
/** One row, memoised on its clip: an arrow key redraws two of up to 1200, not all of them. */
const ClipRow = memo(function ClipRow({ c, on, secret, pick }: { c: Clip, on: boolean, secret: boolean, pick: (id: string) => void }) {
  const k = kindOf(c)
  const host = k === 'link' ? URL.parse(c.text)?.hostname.replace(/^www\./, '') : null
  return (
    <button type="button" className={'item clip-row' + (on ? ' on' : '')} onClick={() => pick(c.id)} onFocus={() => pick(c.id)} onDoubleClick={() => void copyBack(c)}>
      {secret ? <span className="clip-icon"><Icon d={Lock} size={15} /></span>
        : thumbUrl(c) ? <img className="clip-thumb" src={thumbUrl(c)!} alt="" loading="lazy" />
        : k === 'color' ? <span className="clip-icon" style={{ background: c.text.trim() }} />
        : <span className="clip-icon"><Icon d={CLIP_ICON[k]} size={15} /></span>}
      <span className="clip-body">
        <span className={'clip-line' + (k === 'code' && !secret ? ' mono' : '')}>{secret ? 'Hidden: looks like a code or a key' : k === 'image' ? 'Picture' : k === 'link' ? (c.title || host || c.text) : c.text}</span>
        <small className="muted clip-meta">
          {c.pinned && <Icon d={Pin} size={11} />}
          <AppIcon bundle={c.bundle} size={12} />
          <span className="one">{k === 'link' && c.title ? host : c.app}</span>
          <span style={{ marginLeft: 'auto', flex: 'none' }}>{new Date(c.date).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}</span>
        </small>
      </span>
    </button>
  )
})

function ClipsView({ q }: { q: string }) {
  const [clips, setClips] = useState<Clip[] | null>(null)
  const [filter, setFilter] = useState<(typeof FILTERS)[number][0]>('all')
  const [sel, setSel] = useState<string | null>(null)
  const [arm, setArm] = useState(false) // "Clear all" asks once more, since it cannot be undone
  const [shown_, setShown_] = useState<Set<string>>(new Set()) // secrets you asked to see, this visit only
  useEffect(() => {
    const load = () => void readClips().then(setClips)
    load()
    // one change at a time, as the app reports it; anything else reads the whole list again
    return onClips((ch) => setClips((list) => (list && applyClip(list, ch)) ?? (load(), list)))
  }, [])
  useEffect(() => { if (!arm) return; const t = setTimeout(() => setArm(false), 3000); return () => clearTimeout(t) }, [arm])
  const needle = q.trim().toLowerCase()
  const reveal = (id: string) => setShown_(new Set([...shown_, id]))
  const hidden = (c: Clip) => !!c.secret && !shown_.has(c.id)
  const shown = (clips ?? []).filter((c) => (filter === 'all' || filterOf(kindOf(c)) === filter)
    && (!needle || c.text.toLowerCase().includes(needle) || (c.title ?? '').toLowerCase().includes(needle) || (c.app ?? '').toLowerCase().includes(needle)))
  // pinned first, then newest first by day
  const pinned = shown.filter((c) => c.pinned), rest = shown.filter((c) => !c.pinned)
  const day = (t: number) => {
    const d = new Date(t), now = new Date(), y = new Date(); y.setDate(y.getDate() - 1)
    if (d.toDateString() === now.toDateString()) return 'Today'
    if (d.toDateString() === y.toDateString()) return 'Yesterday'
    return d.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' })
  }
  const groups: { label: string, clips: Clip[] }[] = pinned.length ? [{ label: 'Pinned', clips: pinned }] : []
  for (const c of rest) { const l = day(c.date); if (groups.at(-1)?.label !== l) groups.push({ label: l, clips: [] }); groups.at(-1)!.clips.push(c) }
  const order = groups.flatMap((g) => g.clips)
  const cur = order.find((c) => c.id === sel) ?? order[0]
  const remove = (c: Clip) => { const i = order.indexOf(c); setSel(order[i + 1]?.id ?? order[i - 1]?.id ?? null); void removeClip(c.id) }

  // ⌥⌘V (mac.ts) starts at the newest, whatever was picked last time
  useEffect(() => {
    const top = (e: Event) => { if ((e as CustomEvent).detail === 'clips') setSel(null) }
    addEventListener('stash:menu', top)
    return () => removeEventListener('stash:menu', top)
  }, [])
  // the keyboard: ↑↓ move and Enter copies, from the search field too; while nothing is being typed, ⌫ removes and P pins
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement
      const searching = !!el.closest('.search input')
      if (searching && (e.isComposing || !['ArrowDown', 'ArrowUp', 'Enter'].includes(e.key))) return
      if ((!searching && el.closest('input, textarea, select, .cm-editor, button, a, [role="button"]') && !el.closest('.clip-row')) || e.metaKey || e.ctrlKey || e.altKey || !cur) return
      if (e.repeat && (e.key === 'Backspace' || e.key === 'Delete' || e.key === 'Enter')) return
      const i = order.indexOf(cur)
      if (e.key === 'ArrowDown' && order[i + 1]) { e.preventDefault(); setSel(order[i + 1].id) }
      else if (e.key === 'ArrowUp' && i > 0) { e.preventDefault(); setSel(order[i - 1].id) }
      else if (e.key === 'Enter') { e.preventDefault(); void copyBack(cur) }
      else if (e.key === 'Backspace' || e.key === 'Delete') { e.preventDefault(); remove(cur) }
      else if (e.key.toLowerCase() === 'p') { e.preventDefault(); void pinClip(cur.id, !cur.pinned) }
    }
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  })
  // keep the selected row in view as the keys move it
  useEffect(() => { document.querySelector('.clip-row.on')?.scrollIntoView({ block: 'nearest' }) }, [cur?.id])

  return (
    <>
      <section className="list" aria-label="Clipboard">
        <div className="list-head"><b>Clipboard</b><span className="muted" style={{ fontSize: 13 }}>{shown.length}</span></div>
        <div className="chips" role="group" aria-label="Show">
          {FILTERS.map(([k, label]) => <button key={k} type="button" aria-pressed={filter === k} className={'fchip' + (filter === k ? ' on' : '')} onClick={() => setFilter(k)}>{label}</button>)}
        </div>
        <div className="list-body scroll">
          {clips && !shown.length && <p className="muted" style={{ padding: '8px 12px', fontSize: 14 }}>{needle || filter !== 'all' ? 'Nothing copied matches.' : 'Nothing copied yet. Copy something anywhere on this Mac and it shows up here.'}</p>}
          {groups.map((g) => (
            <div key={g.label}>
              <div className="clip-day">{g.label}</div>
              {g.clips.map((c) => <ClipRow key={c.id} c={c} on={c.id === cur?.id} secret={hidden(c)} pick={setSel} />)}
            </div>
          ))}
        </div>
        <div className="keys on"><span><b>⌥⌘V</b> from any app, and back</span><span><b>↑↓</b> move</span><span><b>⏎</b> copy</span><span><b>P</b> pin</span><span><b>⌫</b> remove</span></div>
      </section>
      {cur ? <ClipPreview c={cur} hidden={hidden(cur)} onReveal={() => reveal(cur.id)} onCopy={() => void copyBack(cur)} onRemove={() => remove(cur)} arm={arm} onClear={() => { if (arm) { void clearClips(); setArm(false) } else setArm(true) }} />
        : <section className="sheet"><div className="plain"><div><h1>Clipboard</h1><p>What you copy on this Mac shows up here. It stays on this Mac and never syncs.</p></div></div></section>}
    </>
  )
}

function ClipPreview({ c, hidden, onReveal, onCopy, onRemove, arm, onClear }: { c: Clip, hidden: boolean, onReveal: () => void, onCopy: () => void, onRemove: () => void, arm: boolean, onClear: () => void }) {
  const k = kindOf(c)
  // a picture comes off disk at full size; a copied image file is asked for, since it lives elsewhere
  const [full, setFull] = useState<string | null>(null)
  useEffect(() => {
    setFull(null)
    if (c.kind !== 'file' || !c.thumb) return
    let live = true
    void clipImage(c.id).then((x) => { if (live) setFull(x) })
    return () => { live = false }
  }, [c.id, c.kind, c.thumb])
  const when = new Date(c.date).toLocaleString(undefined, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
  const words = c.text.trim() ? c.text.trim().split(/\s+/).length : 0
  return (
    <section className="sheet" aria-label="Copied item">
      <div className="clip-bar">
        <span className="muted clip-meta" style={{ fontSize: 13 }}><AppIcon bundle={c.bundle} size={16} />{c.app ?? 'Copied'} · {when}</span>
        <span style={{ marginLeft: 'auto', display: 'flex', gap: 6 }}>
          <button type="button" className="btn" onClick={onClear} style={arm ? { color: 'var(--red)' } : undefined}>{arm ? 'Clear all but pinned?' : 'Clear all'}</button>
          <button type="button" className="btn" onClick={() => void pinClip(c.id, !c.pinned)}><Icon d={c.pinned ? PinOff : Pin} size={14} /> {c.pinned ? 'Unpin' : 'Pin'}</button>
          {k === 'link' && <a className="btn" href={c.text} target="_blank" rel="noreferrer" style={{ display: 'inline-flex', alignItems: 'center', gap: 6, textDecoration: 'none' }}><Icon d={ExternalLink} size={14} /> Open</a>}
          {k === 'email' && <a className="btn" href={'mailto:' + c.text.trim()} style={{ display: 'inline-flex', alignItems: 'center', textDecoration: 'none' }}>Write</a>}
          <button type="button" className="btn" aria-label="Remove" title="Remove" onClick={onRemove}><Icon d={Trash2} size={14} /></button>
          <button type="button" className="btn primary" style={{ height: 32, marginTop: 0 }} onClick={onCopy}>Copy</button>
        </span>
      </div>
      <div className="sheet-scroll scroll">
        <div className="clip-view">
          {hidden ? (
            <div className="clip-secret">
              <Icon d={Lock} size={20} />
              <p>This looks like a one-time code or a key, so it is hidden. It is kept on this Mac only, and removed after an hour unless you pin it.</p>
              <button type="button" className="btn" onClick={onReveal}>Show</button>
            </div>
          ) : k === 'image' || (k === 'file' && c.thumb && !c.paths) ? <img className="clip-full" src={k === 'image' ? imageUrl(c) ?? thumbUrl(c) ?? '' : full ?? thumbUrl(c) ?? ''} alt={c.text || 'Copied picture'} />
            : k === 'color' ? (
              <div style={{ display: 'flex', gap: 20, alignItems: 'center' }}>
                <span className="swatch" style={{ background: c.text.trim() }} />
                <span style={{ font: '500 22px/1.3 ui-monospace, SF Mono, Menlo, monospace' }}>{c.text.trim()}</span>
              </div>
            ) : k === 'link' ? (
              <div>
                <h2 className="clip-title">{c.title ?? URL.parse(c.text)?.hostname ?? c.text}</h2>
                <a className="lnk" href={c.text} target="_blank" rel="noreferrer" style={{ wordBreak: 'break-all', fontSize: 14 }}>{c.text}</a>
              </div>
            ) : k === 'file' ? (
              <div><h2 className="clip-title">{c.text}</h2>{(c.paths ?? [c.path]).map((p) => <p key={p} className="muted" style={{ wordBreak: 'break-all', fontSize: 13 }}>{p}</p>)}</div>
            ) : (
              <pre className={'clip-pre' + (k === 'code' ? ' mono' : '')}>{c.text}</pre>
            )}
          {!hidden && (k === 'text' || k === 'code') && (
            <p className="muted" style={{ fontSize: 12, marginTop: 16, display: 'flex', flexWrap: 'wrap', gap: '4px 10px' }}>
              <span>{c.text.length.toLocaleString()} characters · {words.toLocaleString()} words</span>
              {c.rich && <span>Formatting kept: copies back formatted</span>}
              {c.cut && <span>Very long: only the first 50,000 characters were kept</span>}
              {c.source && <a className="lnk" href={c.source} target="_blank" rel="noreferrer" style={{ color: 'var(--muted)' }}>From {URL.parse(c.source)?.hostname.replace(/^www\./, '') ?? 'a page'}</a>}
            </p>
          )}
        </div>
      </div>
    </section>
  )
}

const money = new Intl.NumberFormat(undefined, { style: 'currency', currency: 'EUR' })
const CYCLES = ['weekly', 'monthly', 'quarterly', 'yearly'] as const
const PER: Record<(typeof CYCLES)[number], string> = { weekly: '/wk', monthly: '/mo', quarterly: '/qtr', yearly: '/yr' }

/** One subscription being changed, or a new one (`sub` null). It is kept as a draft and saved once, on Done, Enter or
 *  leaving, so its row does not move to another group mid-word and "up from" names the price it really had. */
function SubEdit({ sub, kind, onClose }: { sub: Sub | null, kind: Sub['kind'], onClose: () => void }) {
  const from = useRef(sub)
  const [d, setD] = useState({ name: sub?.name ?? '', cost: sub?.cost ? String(sub.cost) : '', cycle: sub?.cycle ?? 'monthly' as Sub['cycle'], due: sub?.due ?? null })
  const [pop, setPop] = useState<{ x: number, y: number } | null>(null)
  const draft = useRef<typeof d | null>(d)
  if (draft.current) draft.current = d
  const save = useRef(() => {
    const now = draft.current, was = from.current
    if (!now) return
    const next = { ...now, name: now.name.trim() || was?.name || '', cost: Math.max(0, Number(now.cost) || 0) }
    if (!was) { if (next.name) from.current = addSub({ kind, ...next }); return }
    // only what was changed here: the rest may have moved on another device
    const p = Object.fromEntries(Object.entries(next).filter(([k, v]) => v !== was[k as keyof Sub])) as Partial<Sub>
    if (Object.keys(p).length) { updateSub(was.id, p); from.current = { ...was, ...p } }
  }).current
  useEffect(() => {
    const hide = () => save()
    // before sync's own listener, which sends what is there when the window goes. Not when it is only hidden:
    // someone looking up the price in another tab is not done
    addEventListener('beforeunload', hide, true)
    return () => { removeEventListener('beforeunload', hide, true); save() }
  }, [save])
  // Enter and Esc need the focus in here: when a row opens, and when the date picker that had it closes
  const form = useRef<HTMLFormElement>(null)
  useEffect(() => { if (!pop && !form.current?.contains(document.activeElement)) form.current?.focus({ preventScroll: true }) }, [pop])
  const drop = () => { draft.current = null; onClose() }
  const label = kind === 'expense' ? 'Next charge' : 'Next payday'
  return (
    <>
      <form ref={form} tabIndex={-1} noValidate className="srow subedit" onSubmit={(e) => { e.preventDefault(); onClose() }}
        onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); drop() } else if (e.key === 'Enter' && e.target === e.currentTarget) onClose() }}>
        <label className="f wide">Name<input autoFocus={!sub?.name} value={d.name} placeholder={kind === 'expense' ? 'Netflix' : 'Salary'} onChange={(e) => setD({ ...d, name: e.target.value })} /></label>
        <label className="f">Cost<input type="number" inputMode="decimal" step="0.01" min="0" value={d.cost} placeholder="0.00" onChange={(e) => setD({ ...d, cost: e.target.value })} /></label>
        <label className="f">Every<select value={d.cycle} onChange={(e) => setD({ ...d, cycle: e.target.value as Sub['cycle'] })}>{CYCLES.map((c) => <option key={c} value={c}>{c === 'weekly' ? 'Week' : c === 'monthly' ? 'Month' : c === 'quarterly' ? 'Quarter' : 'Year'}</option>)}</select></label>
        <div className="f">{label}<button type="button" className="day" aria-label={label} aria-haspopup="dialog" aria-expanded={!!pop}
          onMouseDown={(e) => { if (pop) e.stopPropagation() }}
          onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setPop(pop ? null : { x: r.left, y: r.bottom + 6 }) }}><Icon d={P.week} size={14} />{d.due ? new Date(d.due + 'T12:00:00').toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }) : 'No date'}</button></div>
        <div className="f acts">
          <button type="submit" className="btn">Done</button>
          <button type="button" className="btn del" onClick={() => { if (from.current) removeSub(from.current.id); drop() }}>{sub ? 'Delete' : 'Cancel'}</button>
        </div>
      </form>
      {/* outside the form: Enter in it picks a day, and does not close the box */}
      {pop && <DatePop at={pop} value={d.due} onPick={(due) => setD({ ...d, due })} onClose={() => setPop(null)} />}
    </>
  )
}

/** Subscriptions: what goes out (or comes in) each month, the next charge of each, edited in place. */
function SubsSheet({ s }: { s: State }) {
  const [kind, setKind] = useState<'expense' | 'income'>('expense')
  const [open, setOpen] = useState<string | null>(null)
  // the group a row was opened in: it stays there until it is closed, whatever changes meanwhile
  const [held, setHeld] = useState('')
  const list = s.doc.subs.filter((x) => x.kind === kind)
    .map((x) => ({ x, next: core.nextCharge(x) }))
    .sort((a, b) => (a.next ?? '9999').localeCompare(b.next ?? '9999') || a.x.name.localeCompare(b.x.name))
  const total = (k: Sub['kind']) => s.doc.subs.reduce((n, x) => n + (x.kind === k ? core.monthlyCost(x) : 0), 0)
  const month = total(kind), income = total('income'), left = Math.round((income - total('expense')) * 100) / 100
  const count = (k: string) => s.doc.subs.filter((x) => x.kind === k).length
  const today = TODAY(), monthEnd = today.slice(0, 8) + '31', week = addDays(today, 7)
  const when = (next: string | null) => !next ? 'none' : next <= week ? 'week' : next <= monthEnd ? 'month' : 'later'
  const groups = (['week', 'month', 'later', 'none'] as const).map((key) => {
    const rows = list.filter((r) => (r.x.id === open ? held : when(r.next)) === key)
    return { key, rows, label: { week: 'Next 7 days', month: 'Later this month', later: 'Later', none: 'No date' }[key], sum: rows.reduce((n, r) => n + r.x.cost, 0) }
  }).filter((g) => g.rows.length)
  return (
    <section className="sheet" aria-label="Subscriptions"><div className="sheet-scroll scroll">
      <div className="set">
        <div className="subs-head">
          <div>
            <h1>Subscriptions</h1>
            <p className="subs-total"><b>{money.format(month)}</b> a month · {money.format(month * 12)} a year</p>
            {income > 0 && count('expense') > 0 && <p className="subs-left">{left >= 0 ? `${money.format(left)} a month left of your income` : `${money.format(-left)} a month more than comes in`}</p>}
          </div>
          <div className="seg" role="group" aria-label="Which side" style={{ margin: 0 }}>
          {(['expense', 'income'] as const).map((k) => (
            <button key={k} type="button" aria-pressed={kind === k} className={kind === k ? 'on' : ''} onClick={() => { setKind(k); setOpen(null) }}>{k === 'expense' ? 'Expenses' : 'Income'} <span className="muted">{count(k)}</span></button>
            ))}
          </div>
        </div>
        {groups.map((g) => (
          <div key={g.key}>
            <div className="group-head subs-gh"><span>{g.label}</span><span>{money.format(g.sum)}</span></div>
            <div className="group subs">
              {g.rows.map(({ x, next }) => open === x.id ? (
                <SubEdit key={x.id} sub={x} kind={kind} onClose={() => setOpen(null)} />
              ) : (
                <button key={x.id} type="button" className="srow subrow" onClick={() => { setOpen(x.id); setHeld(g.key) }}
                  title={x.cycle === 'monthly' ? undefined : `${money.format(core.monthlyCost(x))} a month`}>
                  <span className="one sname">{x.name || 'Untitled'}{x.was !== undefined && x.was < x.cost && <small className="up"> up from {money.format(x.was)}</small>}</span>
                  <span className="swhen">{next ? dayLabel(next) : ''}</span>
                  <span className="amt">{money.format(x.cost)}<small>{PER[x.cycle]}</small></span>
                </button>
              ))}
            </div>
          </div>
        ))}
        {open === 'new' && <div className="group subs"><SubEdit sub={null} kind={kind} onClose={() => setOpen(null)} /></div>}
        {!list.length && open !== 'new' && <p className="muted">{kind === 'expense' ? 'No subscriptions yet.' : 'No income yet.'}</p>}
        {open !== 'new' && <button type="button" className="btn" style={{ alignSelf: 'flex-start' }} onClick={() => setOpen('new')}>{kind === 'expense' ? 'Add subscription' : 'Add income'}</button>}
      </div>
    </div></section>
  )
}

/** A button for what cannot be taken back: the first click asks, a second within four seconds does it. */
function Sure({ label, ask, del, act }: { label: string, ask: string, del?: boolean, act: () => void }) {
  const [on, setOn] = useState(false)
  useEffect(() => { if (!on) return; const t = setTimeout(() => setOn(false), 4000); return () => clearTimeout(t) }, [on])
  return <button type="button" className={'btn' + (del || on ? ' del' : '')} onClick={() => { setOn(!on); if (on) act() }}>{on ? ask : label}</button>
}

function OtherSheet({ s }: { s: State }) {
  const file = useRef<HTMLInputElement>(null)
  // a backup that was picked, until it is put in place or not
  const [backup, setBackup] = useState<Doc | null>(null)
  // the way back from an import, for as long as this page is open: a toast is gone too soon for it
  const [undo, setUndo] = useState<(() => void) | null>(null)
  const settled = () => { if (s.sync === 'idle' && !sending()) return true; toast('Still syncing with the server. Try again in a moment.'); return false }
  if (s.view.kind === 'trash') {
    const gone = s.doc.notes.filter((n) => n.deletedAt).sort((a, b) => b.deletedAt! - a.deletedAt!)
    return (
      <section className="sheet"><div className="sheet-scroll scroll"><div className="tasks">
        <div><h1>Trash</h1><p className="muted" style={{ margin: '6px 0 0' }}>Deleted notes wait here for 14 days.</p></div>
        <div className="gone-list">{gone.map((n) => {
          const days = Math.floor((Date.now() - n.deletedAt!) / 864e5)
          return (
            <div key={n.id} className="gone">
              <span className="gt"><span className="one">{titleOf(n) || 'Untitled'}</span>
                <small>{days < 1 ? 'Deleted today' : `Deleted ${days} day${days === 1 ? '' : 's'} ago`} · {Math.max(0, 14 - days)} days left</small></span>
              <button type="button" className="src" onClick={() => restore(n.id)}>Restore</button>
              <button type="button" className="src del" onClick={() => purge(n.id)}>Delete now</button>
            </div>
          )
        })}{!gone.length && <p className="muted">Trash is empty.</p>}</div>
      </div></div></section>
    )
  }
  if (s.view.kind === 'subs') return <SubsSheet s={s} />
  const exportDoc = () => {
    const a = document.createElement('a')
    a.href = URL.createObjectURL(new Blob([JSON.stringify(s.doc, null, 2)], { type: 'application/json' }))
    a.download = `stash-${new Date().toISOString().slice(0, 10)}.json`
    a.click()
    URL.revokeObjectURL(a.href)
  }
  const n = live(s.doc).length
  const pics = s.doc.notes.some((x) => x.body.includes('](/api/blob/'))
  return (
    <section className="sheet" aria-label="Settings"><div className="sheet-scroll scroll">
      <div className="set">
        <h1>Settings</h1>
        <section>
          <h2>Appearance</h2>
          <div className="group">
            <div className="srow">
              <div className="lbl">Theme<small>System follows this device.</small></div>
              <div className="seg" role="group" aria-label="Theme">
                {(['system', 'light', 'dark'] as const).map((t) => (
                  <button key={t} type="button" aria-pressed={s.ui.theme === t} className={s.ui.theme === t ? 'on' : ''} onClick={() => setUi({ theme: t })}>{t[0].toUpperCase() + t.slice(1)}</button>
                ))}
              </div>
            </div>
          </div>
        </section>
        <section>
          <h2>Data</h2>
          <div className="group">
            <div className="srow">
              <div className="lbl">Export backup<small>{n} {n === 1 ? 'note' : 'notes'}, {s.doc.folders.length} {s.doc.folders.length === 1 ? 'folder' : 'folders'} and your subscriptions, as one file.{pics && ' Pictures stay on the server.'}</small></div>
              <button type="button" className="btn" onClick={exportDoc}>Export</button>
            </div>
            <div className="srow">
              {backup ? <>
                <div className="lbl">Replace everything here?<small>{n} {n === 1 ? 'note' : 'notes'} here and on your other devices make way for the {live(backup).length} in this file.</small></div>
                <button type="button" className="btn" onClick={() => setBackup(null)}>Cancel</button>
                <button type="button" className="btn del" onClick={() => { if (!settled()) return; const back = importDoc(backup); setUndo(() => back); setBackup(null) }}>Replace</button>
              </> : <>
                <div className="lbl">Import backup<small>Replaces what is here, after asking. A Stash 7 file is converted, finished tasks left out.</small></div>
                {undo && <button type="button" className="btn" onClick={() => { if (settled()) { undo(); setUndo(null) } }}>Undo import</button>}
                <button type="button" className="btn" onClick={() => file.current?.click()}>Import…</button>
              </>}
              <input ref={file} type="file" accept="application/json" hidden onChange={async (e) => {
                const f = e.target.files?.[0]
                if (f) { const d = readBackup(await f.text()); if (d) setBackup(d); else toast('That is not a Stash backup, or it has no notes. Nothing was changed.') }
                e.target.value = ''
              }} />
            </div>
          </div>
        </section>
        {mac && <WritingSetting />}
        <Account />
        <section>
          <h2>About</h2>
          <div className="group">
            <div className="srow">
              <div className="lbl">Version<small>{s.update === 'new' ? 'A newer version is ready.' : s.update === 'current' ? 'Up to date. Stash checks on its own.' : 'Stash checks for updates on its own.'}</small></div>
              <span className="muted" style={{ fontVariantNumeric: 'tabular-nums' }}>{__BUILD__}</span>
              {s.update === 'new' && <button type="button" className="btn" onClick={reload}>Reload</button>}
            </div>
            {!mac && /Macintosh/.test(navigator.userAgent) && !navigator.maxTouchPoints && <div className="srow">
              <div className="lbl">Stash for Mac<small>Adds the Clipboard, Writing and a menu bar icon. It updates itself.</small></div>
              <a className="btn" href="/Stash.zip" download>Download</a>
            </div>}
          </div>
        </section>
      </div>
    </div></section>
  )
}

/* ---------- Settings: checking English while typing (Mac app only) ---------- */
function WritingSetting() {
  const [on, setOn] = useState<WritingMode | null>(null)
  useEffect(() => { void writingMode().then(setOn) }, [])
  return (
    <section>
      <h2>Writing</h2>
      <div className="group">
        <div className="srow">
          <div className="lbl">Check English while typing<small>On underlines what to fix in any app on this Mac and says why. Quiet shows nothing while you type and keeps the mistakes for the Writing page. ⌥⌘E checks either way.</small></div>
          <div className="seg" role="group" aria-label="Check English while typing">
            {([['on', 'On'], ['quiet', 'Quiet'], ['off', 'Off']] as const).map(([v, label]) => (
              <button key={v} type="button" aria-pressed={on === v} className={on === v ? 'on' : ''} onClick={() => void writingMode(v).then(setOn)}>{label}</button>
            ))}
          </div>
        </div>
      </div>
    </section>
  )
}

/* ---------- Settings: who is signed in, and Claude's way in ---------- */
/** A key just for Claude: shown once when made, replaceable, revocable, never your password. */
function ClaudeKey() {
  const [key, setKey] = useState<{ created: number, used: number | null } | null | undefined>(undefined)
  const [token, setToken] = useState<string | null>(null)
  const api = (method: string) => fetch('/api/claude-key', { method, credentials: 'same-origin' }).then((r) => { if (!r.ok) throw new Error(String(r.status)); return r.json() })
  const failed = () => toast('The server did not answer, so the key is as it was.')
  useEffect(() => { void api('GET').then((j) => setKey(j.key)).catch(() => {}) }, [])
  if (key === undefined) return null
  const make = () => void api('POST').then((j) => { setToken(j.token); setKey(j.key) }).catch(failed)
  const cmd = token && `claude mcp add --transport http stash ${location.origin}/mcp --header "Authorization: Bearer ${token}"`
  const when = (t: number) => new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })
  return (
    <section>
      <h2>Claude</h2>
      <div className="group">
        {cmd ? (
          <div className="srow" style={{ flexWrap: 'wrap' }}>
            <div className="lbl">Your new Claude key<small>Run this once in a terminal. The key is shown only now; copy it before you leave this page.</small></div>
            <code className="cmd" onClick={(e) => getSelection()?.selectAllChildren(e.currentTarget)}>{cmd}</code>
            <button type="button" className="btn primary" style={{ height: 32, marginTop: 0 }} onClick={() => { void navigator.clipboard?.writeText(cmd); toast('Command copied') }}>Copy</button>
          </div>
        ) : (
          <div className="srow">
            <div className="lbl">Connect Claude Code
              <small>{key ? `Key made ${when(key.created)}, ${key.used ? 'last used ' + ago(key.used).toLowerCase() : 'not used yet'}.` : 'Make a key and Claude can search, write and tick off notes here. It is not your password, and you can revoke it any time.'}</small>
            </div>
            {key && <Sure label="Revoke" ask="Cut Claude off?" del act={() => void api('DELETE').then(() => { setKey(null); toast('Claude key revoked') }).catch(failed)} />}
            {key ? <Sure label="Replace key" ask="Old one stops. Sure?" act={make} /> : <button type="button" className="btn" onClick={make}>Make a key</button>}
          </div>
        )}
      </div>
    </section>
  )
}

function Account() {
  const [user, setUser] = useState<string | null>(null)
  useEffect(() => {
    void fetch('/api/me', { credentials: 'same-origin' }).then((r) => (r.ok ? r.json() : null)).then((j) => setUser(j?.user ?? null)).catch(() => {})
  }, [])
  const [others, setOthers] = useState<{ device: string | null, seen: number, current: boolean }[]>([])
  useEffect(() => {
    void fetch('/api/sessions', { credentials: 'same-origin' }).then((r) => (r.ok ? r.json() : null)).then((j) => setOthers(j?.sessions ?? [])).catch(() => {})
  }, [])
  if (!user) return null
  const out = async (path: string) => {
    const left = unsent()
    if (left.length || getState().sync !== 'idle') {
      const n = getState().doc.notes.find((x) => left.includes('note:' + x.id))
      toast(`${n ? `“${titleOf(n) || 'Untitled'}” has` : 'Some changes here have'} not reached the server yet, and signing out would lose ${n ? 'it' : 'them'}.`)
      return
    }
    const r = await fetch(path, { method: 'POST', credentials: 'same-origin' }).catch(() => null)
    if (!r?.ok) { toast('The server did not answer, so you are still signed in.'); return }
    // this device's copy goes too: a signed-out Mac should not keep showing the notes
    flushDoc()   // nothing left to write on the way out, which would bring it back
    for (const k of ['stash8', 'stash8-sync']) localStorage.removeItem(k)
    location.reload()
  }
  // newest first from the server: each kind of device once, with when it was last here
  const seen = new Map<string, number>()
  for (const o of others) if (!o.current && !seen.has(o.device ?? 'Unknown device')) seen.set(o.device ?? 'Unknown device', o.seen)
  return (
    <>
      <ClaudeKey />
      <section>
        <h2>Account</h2>
        <div className="group">
          <div className="srow">
            <div className="lbl">Signed in as {user}<small>Signing out here keeps your notes on the server; this device forgets them until you sign in again.</small></div>
            <button type="button" className="btn" onClick={() => void out('/api/logout')}>Sign out</button>
          </div>
          {seen.size > 0 && <div className="srow">
            <div className="lbl">Also signed in<small>{[...seen].map(([d, t]) => `${d}, ${ago(t).toLowerCase()}`).join(' · ')}. Signing out everywhere takes this device and the Claude key too. A lost device gets nothing new, but keeps the notes it already has.</small></div>
            <Sure label="Sign out everywhere" ask="Every device. Sure?" act={() => void out('/api/logout-all')} />
          </div>}
        </div>
      </section>
    </>
  )
}

/* ---------- signing in: only ever seen when the server says this device is not ---------- */
function SignIn() {
  const [user, setUser] = useState('')
  const [pass, setPass] = useState('')
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [show, setShow] = useState(false)
  return (
    <div className="signin">
      <form onSubmit={async (e) => {
        e.preventDefault(); setBusy(true); setErr(await signIn(user.trim(), pass)); setBusy(false)
      }}>
        <span className="wordmark" style={{ fontSize: 22 }}>stash</span>
        <label>Name<input autoFocus autoComplete="username" value={user} onChange={(e) => setUser(e.target.value)} /></label>
        <label>Password
          <span className="pw">
            <input type={show ? 'text' : 'password'} autoComplete="current-password" value={pass} onChange={(e) => setPass(e.target.value)} />
            <button type="button" className="icon" aria-label={show ? 'Hide password' : 'Show password'} aria-pressed={show} onMouseDown={(e) => e.preventDefault()} onClick={() => setShow(!show)}>
              <Icon d={show ? EyeOff : Eye} size={16} />
            </button>
          </span>
        </label>
        {err && <p className="err" role="alert">{err[0].toUpperCase() + err.slice(1)}.</p>}
        <button type="submit" className="btn primary" disabled={busy || !user.trim() || !pass}>{busy ? 'Signing in…' : 'Sign in'}</button>
      </form>
    </div>
  )
}

/* ---------- the window ---------- */
export default function App() {
  const s = useStore()
  const search = useRef<HTMLInputElement>(null)
  const editorFocus = useRef<((end?: boolean) => void) | null>(null)
  const [focus, setFocus] = useState(false)
  const [menu, setMenu] = useState<{ id: string, x: number, y: number } | null>(null)
  const [dragging, setDragging] = useState<string | null>(null)
  /* A phone, or a window dragged that narrow: one thing at a time. The list, or the note open over
     it with a way back; the sidebar a drawer that slides in rather than a column that takes room. */
  const [narrow, setNarrow] = useState(() => matchMedia('(max-width: 760px)').matches)
  const [drawer, setDrawer] = useState(false)
  const [reading, setReading] = useState(false)
  useEffect(() => {
    const m = matchMedia('(max-width: 760px)')
    const on = () => setNarrow(m.matches)
    m.addEventListener('change', on)
    return () => m.removeEventListener('change', on)
  }, [])
  // going somewhere else in the sidebar closes the drawer and puts the note away
  // a new view starts at its list, unless a note was opened from the sidebar to be read
  const keepReading = useRef(false)
  useEffect(() => { setDrawer(false); setReading(keepReading.current); keepReading.current = false }, [s.view])
  // the search a note was opened by, kept once the field is cleared: the note opens at what was found
  const [opened, setOpened] = useState<{ id: string, q: string } | null>(null)
  const openNote = (id: string, q = getState().q) => { select(id); setReading(true); setOpened(q.trim() ? { id, q } : null) }
  const goNote = (id: string, folder: string | null) => { keepReading.current = true; setView(folder ? { kind: 'notes', folder, tag: null } : { kind: 'notes', folder: null, tag: null, only: 'inbox' }); select(id) }
  /* New makes the note at once, in the folder open in the sidebar, with the cursor in its title.
     Drawn before the focus and not after a timeout: a phone opens its keyboard only within the tap. */
  const fresh = useRef<string | null>(null)
  const dropBlank = (id: string | null) => {
    const n = getState().doc.notes.find((x) => x.id === id)
    if (n && !n.due && !n.done && !n.body.replace(/^#/, '').trim()) purge(n.id)
  }
  const newNote = (folder: string | null, title = '') => {
    const last = fresh.current
    flushSync(() => { const id = create(title, folder); fresh.current = id; goNote(id, folder); setReading(true); setDrawer(false); dropBlank(last) })
    if (title) editorFocus.current?.(true); else document.querySelector<HTMLElement>('.title')?.focus()
  }
  const actRef = useRef({ openNote, goNote, setMenu, setDragging, newNote })
  actRef.current = { openNote, goNote, setMenu, setDragging, newNote }
  const rowAct = useMemo<RowActions>(() => ({
    add: (folder) => actRef.current.newNote(folder),
    open: (id) => actRef.current.openNote(id),
    // from the sidebar: the note's own folder becomes the place, so a title typed next is made there
    go: (id) => { const f = getState().doc.notes.find((n) => n.id === id)?.folder ?? null; actRef.current.goNote(id, f) },
    menu: (id, x, y) => { select(id); actRef.current.setMenu({ id, x, y }) },
    drag: (id) => actRef.current.setDragging(id),
  }), [])
  /* Typing in the search field paints the letter first and the results after: every letter can put
     another note on top, and opening it rebuilds the editor, which held the field up. Only a
     query being typed waits: another page or folder shows its list at once, and so does the note
     of a cleared field, a click or ⌘N. */
  const dq0 = useDeferredValue(s.q), dview = useDeferredValue(s.view)
  const dq = dview === s.view ? dq0 : s.q
  const shown = useRef(s.sel)
  const sel = s.q && dq !== s.q ? shown.current : s.sel
  useEffect(() => { shown.current = sel })
  const list = useMemo(() => visibleNotes({ ...s, q: dq }), [s.doc, s.view, dq]) // eslint-disable-line react-hooks/exhaustive-deps
  const cur = s.view.kind === 'notes' ? (s.doc.notes.find((n) => n.id === sel && !n.deletedAt) ?? list[0]) : undefined
  const q = s.q.trim()
  const typed = useMemo(() => (dq.trim() ? { q: dq } : null), [dq])
  const find = opened && opened.id === cur?.id && (!q || opened.q === s.q) ? opened : typed
  // read once: coming back to the note later is not coming from the search
  useEffect(() => { setOpened((o) => (o && o.id !== cur?.id ? null : o)) }, [cur?.id])
  // the folder (or 'inbox') open in the sidebar; with none open, New goes where the open note is
  const [place, setPlace] = useState<string | null>(null)
  const intoId = place ?? cur?.folder
  const into = s.doc.folders.some((f) => f.id === intoId) ? intoId! : null
  // a new note left with nothing in it was a slip, not a note
  useEffect(() => {
    const id = fresh.current
    if (!id || (id === cur?.id && (!narrow || reading))) return
    fresh.current = null
    dropBlank(id)
  }, [cur?.id, narrow, reading])

  // theme
  useEffect(() => {
    /* One cross-fade of the whole window instead of every element easing its own colours on its own
       clock, which read as lag. Element transitions are held off while the new look is captured. */
    const apply = () => {
      const root = document.documentElement
      const t = s.ui.theme === 'system' ? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light') : s.ui.theme
      if (root.dataset.theme === t) return
      const swap = () => { root.classList.add('theming'); root.dataset.theme = t; requestAnimationFrame(() => requestAnimationFrame(() => root.classList.remove('theming'))) }
      if (!root.dataset.theme || !document.startViewTransition || matchMedia('(prefers-reduced-motion: reduce)').matches) swap()
      else document.startViewTransition(swap)
    }
    apply()
    const m = matchMedia('(prefers-color-scheme: dark)')
    m.addEventListener('change', apply)
    return () => m.removeEventListener('change', apply)
  }, [s.ui.theme])

  // keys that work everywhere
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (document.querySelector('dialog[open]')) return   // the note behind an open box is not what the keys are for
      const mod = e.metaKey || e.ctrlKey
      const typing = (e.target as HTMLElement).closest('input, textarea, select, .cm-editor')
      /* ⌘F, what most Mac apps use; ⌘/ still works, by the character and by the key that types it where
         "/" is shifted (⇧7 on a German keyboard, which reaches the page as "7" once ⌘ is held). */
      if (mod && (e.key.toLowerCase() === 'f' || e.key === '/' || (e.shiftKey && e.code === 'Digit7'))) { e.preventDefault(); search.current?.focus(); search.current?.select() }
      else if (mod && e.key === '\\') { e.preventDefault(); setUi({ sidebar: !getState().ui.sidebar }) }
      else if (mod && e.key.toLowerCase() === 'n') { e.preventDefault(); rowAct.add(into) }
      else if (mod && e.key.toLowerCase() === 'd' && !e.shiftKey) {
        // today's note: one per day, titled with the date, found again or made
        e.preventDefault()
        const day = new Date().toLocaleDateString('sv')
        const had = live(getState().doc).find((n) => titleOf(n) === day)
        if (had) select(had.id); else create(day, null)
        setTimeout(() => document.querySelector<HTMLElement>('.cm-content')?.focus())
      }
      else if (mod && e.key === 'Backspace' && !typing && cur) { e.preventDefault(); remove(cur.id) }
      else if (e.key === 'Escape' && (e.target as HTMLElement).closest('.cm-editor, .title')) { e.preventDefault(); search.current?.focus() }
    }
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  }, [cur, into, rowAct])

  const onSearchKey = (e: React.KeyboardEvent) => {
    // on Clipboard the field only filters: Enter does not make a note, the arrows are the list's
    if (s.view.kind === 'clips') { if (e.key === 'Escape') setQuery(''); return }
    // the store, not what is on screen: Enter or an arrow right after the last letter acts on that letter's results
    const st = getState()
    const step = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0
    const now = !step && e.key !== 'Enter' ? [] : s === st && dq === s.q ? list : visibleNotes(st)
    const at = st.view.kind === 'notes' ? (st.doc.notes.find((n) => n.id === st.sel && !n.deletedAt) ?? now[0])?.id : undefined
    const to = now[now.findIndex((n) => n.id === at) + step]
    if (e.key === 'Enter') {
      e.preventDefault()
      // a search that found nothing opens nothing, rather than the note that was open before it
      if (at && (!st.q.trim() || now.some((n) => n.id === at))) { const was = st.q; setQuery(''); openNote(at, was); setTimeout(() => editorFocus.current?.()) }
    } else if (step && to) { e.preventDefault(); select(to.id) }
    else if (e.key === 'Escape') setQuery('')
  }

  const v = s.view
  const listTitle = v.kind === 'notes' ? (q ? 'Results' : v.only === 'inbox' ? 'Inbox' : v.folder ? folderPath(s.doc, v.folder) : v.tag ? '#' + v.tag : 'Notes') : ''

  // the whole window, no bar above it: the form sits in the true middle (the Mac app's own strip still drags it)
  if (s.auth === false) return <div className="app"><SignIn /></div>

  return (
    <div className={'app' + (narrow ? ' small' : '')}>
      <header className="top">
        <div className="brand">
          <span className="wordmark">stash</span>
          <button type="button" className="icon" aria-label="Show or hide the sidebar" title="Sidebar ⌘\" onClick={() => (narrow ? setDrawer(!drawer) : setUi({ sidebar: !s.ui.sidebar }))}><Icon d={P.side} size={17} /></button>
        </div>
        <label className="search">
          <Icon d={P.search} />
          <input ref={search} type="text" aria-label={v.kind === 'clips' ? 'Search clipboard' : 'Search notes'} placeholder={v.kind === 'clips' ? 'Search clipboard' : 'Search notes'} value={s.q}
            onChange={(e) => { setQuery(e.target.value); setReading(false) /* a phone: the results, not the note over them */ }} onKeyDown={onSearchKey} onFocus={() => setFocus(true)} onBlur={() => setFocus(false)} />
          <span className="hint">{!s.q && !focus && <kbd className="cap">⌘F</kbd>}</span>
          {s.q && <button type="button" className="icon" aria-label="Clear the search" onMouseDown={(e) => e.preventDefault()} onClick={() => { setQuery(''); search.current?.focus() }}><Icon d={X} size={14} /></button>}
        </label>
        {s.sync === 'offline' && <span className="muted" style={{ flex: 'none', fontSize: 12, padding: '0 6px', justifySelf: 'end' }} title="Changes are kept on this device and go up when the server answers again">Offline</span>}
      </header>

      <div className="body">
        {narrow && drawer && <div className="scrim" onClick={() => setDrawer(false)} />}
        <Sidebar s={s} off={narrow ? !drawer : !s.ui.sidebar} dragging={dragging} act={rowAct} cur={cur?.id} place={place} setPlace={setPlace} into={into} />
        {!narrow && <Rail s={s} off={s.ui.sidebar} act={rowAct} into={into} />}
        <div className={'page' + (s.ui.sidebar ? '' : ' narrow') + (reading ? ' reading' : '')}>
          {v.kind === 'notes' && (
            <>
              {/* the notes are in the sidebar now: the list is for a search, a tag, and a phone's one column */}
              {(narrow || q || (v.kind === 'notes' && v.tag)) && <section className="list" aria-label="Notes">
                <div className="list-head"><b className="one">{listTitle}</b><span className="muted" style={{ fontSize: 13 }}>{list.length}</span>{narrow && <button type="button" className="btn" onClick={() => rowAct.add(v.folder)}>New</button>}</div>
                <div className="list-body scroll">
                  {list.map((n) => <NoteRow key={n.id} n={n} q={dq.trim()} on={n.id === cur?.id} act={rowAct} folder={!n.folder ? undefined : v.kind === 'notes' && v.folder && !q ? (n.folder === v.folder ? undefined : s.doc.folders.find((x) => x.id === n.folder)?.name) : folderPath(s.doc, n.folder)} color={folderColor(s.doc, n.folder)} />)}
                  {!list.length && <p className="muted" style={{ margin: 0, padding: '8px 12px', fontSize: 14 }}>{q ? 'Nothing matches.' : 'No notes here yet.'}</p>}
                  {q && !q.startsWith('#') && <button type="button" className="make" onClick={() => newNote(into, q)}><Icon d={Plus} size={15} /><span className="one">New note “{q}”{into && ` in ${folderPath(s.doc, into)}`}</span></button>}
                </div>
                <div className={'keys' + (focus ? ' on' : '')}><span><b>⏎</b> open</span><span><b>↑↓</b> move</span><span><b>esc</b> clear</span></div>
              </section>}
              {cur ? <NoteSheet key={cur.id} s={s} note={cur} find={find} focusRef={editorFocus} onBack={narrow ? () => setReading(false) : undefined} />
                : <section className="sheet"><div className="plain"><div><h1>No note open</h1><p><button type="button" className="btn" onClick={() => rowAct.add(into)}>New note</button></p></div></div></section>}
            </>
          )}
          {(v.kind === 'trash' || v.kind === 'subs' || v.kind === 'settings') && <OtherSheet s={s} />}
          {v.kind === 'clips' && <ClipsView q={s.q} />}
          {v.kind === 'writing' && <WritingSheet />}
          {v.kind === 'bots' && <BotsSheet onGone={toNotes} />}
        </div>
      </div>

      {menu && <NoteMenu s={s} at={menu} id={menu.id} onClose={() => setMenu(null)} />}
      {s.toast && (
        <div role="status" className="toast">
          <span>{s.toast.text}</span>
          {s.toast.undo && <button type="button" onClick={s.toast.undo}>{s.toast.label ?? 'Undo'}</button>}
          {!s.toast.undo && <button type="button" aria-label="Dismiss" onClick={closeToast}><Icon d={P.x} size={12} w={2} /></button>}
        </div>
      )}
    </div>
  )
}

