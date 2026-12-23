import { memo, useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  AlignLeft, AtSign, Bot as BotIcon, Check as Tick, CircleCheck, Inbox, CalendarDays, ChevronLeft, ChevronRight, ClipboardList, Code, Copy, SpellCheck2, ExternalLink, File as FileIcon, Image as ImageIcon, Link2, Lock, Palette, Phone, Pin, PinOff, CreditCard, Eye, EyeOff, FileText, FolderPlus, Pencil, Plus, Folder, Hash, PanelLeft, Search, Settings2, Trash2, X, type LucideIcon,
} from 'lucide-react'
import { Editor } from './editor.tsx'
import * as core from '../lib/core.ts'
import { mentionIn, resolveDay } from '../lib/notes.ts'
import { signIn } from './sync.ts'
import { BotsSheet, useHasBots } from './bots.tsx'
import { appIcon, applyClip, clearClips, clipImage, copyClip, imageUrl, mac, onClips, onWriting, pinClip, readClips, readWriting, removeClip, thumbUrl, writingMode, type Clip, type WritingMode } from './mac.ts'
import { patterns, type Kept, drills, sameSentence } from '../lib/writing.ts'
import {
  addFolder, addTo, homeless, undoBodies, pathOf, placeFolder, sortFolders, addSub, addTag, FOLDER_COLORS, folderColor, folderColorKey, setFolderColor, setDone, duplicate, factsOf, purge, toast, TODAY, bucket, closeToast, reload, removeFolder, removeSub, renameFolder, updateSub, create, dayLabel, folderPath, getState, importDoc, live, move,
  linkMention, relinkAll, remove, removeTag, restore, select, setBody, setDue, setQuery, setTitle, setUi, setView, tagsOf, titleOf,
  useStore, visibleNotes, type Doc, type Note, type State,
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
const NoteRow = memo(function NoteRow({ n, on, act, folder, color }: { n: Note, on: boolean, act: RowActions, folder?: string, color?: string }) {
  const f = factsOf(n)
  const all = f.tasks.length + f.done
  return (
    <button type="button" draggable className={'item' + (on ? ' on' : '') + (n.done ? ' done' : '')}
      onClick={() => act.open(n.id)}
      onContextMenu={(e) => { e.preventDefault(); act.menu(n.id, e.clientX, e.clientY) }}
      onDragStart={(e) => { e.dataTransfer.setData('text/stash-note', n.id); e.dataTransfer.effectAllowed = 'move'; act.drag(n.id) }}
      onDragEnd={() => act.drag(null)}
    >
      <b className="nt">{titleOf(n) || 'Untitled'}</b>
      {f.preview && <span className="np">{f.preview}</span>}
      <span className="nm">
        <span>{ago(n.edited)}{folder && <> · <span className="nf"><Icon d={P.folder} size={13} style={{ color }} />{folder}</span></>}</span>
        {all > 0 && <span className="nbar" title={`${f.done} of ${all} done`}><span className="track"><i style={{ width: `${Math.round(f.done / all * 100)}%` }} /></span>{f.done}/{all}</span>}
      </span>
    </button>
  )
})
interface RowActions { add: (folder: string | null) => void, open: (id: string) => void, go: (id: string) => void, menu: (id: string, x: number, y: number) => void, drag: (id: string | null) => void }
const words = (s: string) => s.replace(/[#*[\]@>-]/g, ' ').split(/\s+/).filter(Boolean).length
/** the note's text without its title line */
const textOf = (n: Note) => { const i = n.body.indexOf('\n'); return i < 0 ? '' : n.body.slice(i + 1).replace(/^\n/, '') }

/* ---------- the sidebar: a tree, each child hung off its parent's icon ---------- */
interface Node { addLabel?: string, note?: string, folder?: string, color?: string, add?: () => void, key: string, label: string, icon: LucideIcon | null, n?: number | string, late?: boolean, on?: boolean, go?: () => void, fold?: string, kids?: Node[], mt?: boolean, more?: boolean, drop?: string | null }
interface Row extends Node { depth: number, d: string, open: boolean }
/* The whole tree's lines are one path in one SVG, every point drawn once: drawn row by row, the
   see-through ends of neighbouring pieces overlapped by a fraction of a pixel and showed as seams. */
const BX = [30, 52, 74]
const PAD = [22, 44, 66, 88]
const ROW = 30, GAP = 10
/* Lines are collected as geometry, not drawn per row: every vertical stretch at one x is merged into
   a single stroke, and a branch adds only its curve and stub from where it leaves the trunk. Drawn
   any other way, a trunk is stroked twice in places and those stretches read as seams. */
interface Lines { vert: Map<number, [number, number][]>, hooks: string[] }
function flatten(nodes: Node[], fold: Record<string, boolean>, lines: Lines, depth = 0, cont: boolean[] = [], out: Row[] = [], at = { y: 0 }) {
  const v = (x: number, a: number, b: number) => { const l = lines.vert.get(x) ?? []; l.push([a, b]); lines.vert.set(x, l) }
  nodes.forEach((nd, i) => {
    const last = i === nodes.length - 1
    const open = nd.fold ? !fold[nd.fold] : true
    if (nd.mt) at.y += GAP
    const y = at.y
    cont.forEach((c, lvl) => { if (c) v(BX[lvl], y, y + ROW) })
    if (depth > 0) {
      const x = BX[depth - 1]
      v(x, y, last ? y + 9 : y + ROW)
      /* the last child turns the corner on a curve (╰─); the others leave the trunk straight out (├─),
         starting at its edge: a curve peeling off a trunk that carries on overlaps it at a shallow
         angle, and that sliver showed as a dot at every branch */
      lines.hooks.push(last ? `M${x} ${y + 9}A6 6 0 0 0 ${x + 6} ${y + 15}H${x + 10}` : `M${x + 0.75} ${y + 15}H${x + 10}`)
    }
    if (nd.kids?.length && open) v(BX[depth], y + 25, y + ROW)
    at.y += ROW
    out.push({ ...nd, depth, d: '', open })
    if (nd.kids?.length && open) flatten(nd.kids, fold, lines, depth + 1, depth > 0 ? [...cont, !last] : [], out, at)
  })
  return out
}
/** One path for the whole tree: each column's stretches merged where they meet, then the branches. */
function treePath(lines: Lines) {
  const d: string[] = []
  for (const [x, runs] of lines.vert) {
    runs.sort((a, b) => a[0] - b[0])
    let [s0, e0] = runs[0]
    for (const [s1, e1] of runs.slice(1)) {
      if (s1 <= e0) e0 = Math.max(e0, e1)
      else { d.push(`M${x} ${s0}V${e0}`); [s0, e0] = [s1, e1] }
    }
    d.push(`M${x} ${s0}V${e0}`)
  }
  return d.join('') + lines.hooks.join('')
}

// the Bots page, restored for an account without bots, hands back to Notes
const toNotes = () => setView({ kind: 'notes', folder: null, tag: null, only: 'inbox' })

function Sidebar({ s, off, dragging, act, cur }: { s: State, off: boolean, dragging: string | null, act: RowActions, cur?: string }) {
  const bots = useHasBots(s.auth)
  const [over, setOver] = useState<string | null>(null)
  // a folder being dragged, and which half of the row under it the drop would land beside
  const [fdrag, setFdrag] = useState<string | null>(null)
  const [after, setAfter] = useState(false)
  // the folder being named right now, and the one a right-click is about
  const [editing, setEditing] = useState<string | null>(null)
  const [fmenu, setFmenu] = useState<{ id: string, x: number, y: number } | null>(null)
  const v = s.view
  /* The notes are the tree's leaves: a folder's sub-folders, then its notes by title. A click on a
     folder folds it; a click on a note opens it. Finished notes leave the tree. */
  const notes = useMemo(() => live(s.doc).filter((n) => !n.done).sort((a, b) => titleOf(a).localeCompare(titleOf(b))), [s.doc])
  const noteNode = (n: Note): Node => ({ key: 'n:' + n.id, note: n.id, label: titleOf(n) || 'Untitled', icon: null, on: v.kind === 'notes' && cur === n.id, go: () => act.go(n.id) })
  const folderNode = (f: Doc['folders'][number]): Node => {
    const kids = [...sortFolders(s.doc.folders.filter((k) => k.parent === f.id)).map(folderNode), ...notes.filter((n) => n.folder === f.id).map(noteNode)]
    return { key: f.id, folder: f.id, color: folderColor(s.doc, f.id), label: f.name, icon: P.folder, drop: f.id, add: () => act.add(f.id), addLabel: `New in ${f.name}`, kids, fold: kids.length ? 'f:' + f.id : undefined }
  }
  const inbox = notes.filter(homeless(s.doc)).map(noteNode)
  const tree: Node[] = [
    { key: 'new', label: 'New', icon: Plus, go: () => act.add(null) },
    { key: 'folders', label: 'Folders', icon: P.folder, mt: true, fold: 'folders', add: () => { setUi({ fold: { ...s.ui.fold, folders: false } }); setEditing(addFolder(null)) }, kids: sortFolders(s.doc.folders.filter((f) => !f.parent)).map(folderNode) },
    { key: 'inbox', label: 'Inbox', icon: Inbox, mt: true, drop: null, kids: inbox, fold: inbox.length ? 'inbox' : undefined },
  ]
  const toggle = (k: string) => setUi({ fold: { ...s.ui.fold, [k]: !s.ui.fold[k] } })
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
  const row = (r: Row | (Node & { depth: 0, d: '', open: true })) => {
    const droppable = dragging && r.drop !== undefined
    const slot = fdrag && r.folder && r.folder !== fdrag
    return (
      <div key={r.key} className={'row' + (r.mt ? ' gap' : '')}>
        {r.fold && (
          /* a folder's arrow sits in its count's place, shown on hover and while it is folded */
          <button type="button" className={'fold' + (r.depth ? ' sub' : '') + (r.open ? ' open' : '')} aria-label={(r.open ? 'Fold ' : 'Unfold ') + r.label} aria-expanded={r.open} onClick={() => toggle(r.fold!)}>
            <Icon d={P.chev} size={11} w={2.25} />
          </button>
        )}
        {r.add && <button type="button" className={'add' + (r.fold && r.depth ? ' two' : '')} aria-label={r.addLabel ?? 'New folder'} title={r.addLabel ?? 'New folder'} onClick={r.add}><Icon d={Plus} size={14} w={1.75} /></button>}
        {editing === r.key && r.folder ? (
          <input
            className="rename" aria-label="Folder name" autoFocus defaultValue={r.label} style={{ marginLeft: PAD[r.depth] + 26 }}
            onFocus={(e) => e.target.select()}
            onBlur={(e) => { renameFolder(r.folder!, e.target.value); setEditing(null) }}
            onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); else if (e.key === 'Escape') setEditing(null) }}
          />
        ) : (
        <button
          type="button"
          onContextMenu={r.folder ? (e) => { e.preventDefault(); setFmenu({ id: r.folder!, x: e.clientX, y: e.clientY }) } : r.note ? (e) => { e.preventDefault(); act.menu(r.note!, e.clientX, e.clientY) } : undefined}
          onDoubleClick={r.folder ? () => setEditing(r.folder!) : undefined}
          className={'nav' + (r.on ? ' on' : '') + (r.more ? ' more' : '') + (r.fold && r.depth ? ' kids' + (r.open ? '' : ' shut') : '') + (droppable && over === r.key ? ' drop' : '') + (slot && over === r.key ? (after ? ' put-after' : ' put-before') : '')}
          draggable={(!!r.folder || !!r.note) && !dragging}
          onDragStart={r.folder ? (e) => { e.dataTransfer.setData('text/stash-folder', r.folder!); e.dataTransfer.effectAllowed = 'move'; setFdrag(r.folder!) }
            : r.note ? (e) => { e.dataTransfer.setData('text/stash-note', r.note!); e.dataTransfer.effectAllowed = 'move'; act.drag(r.note!) } : undefined}
          onDragEnd={r.folder ? () => { setFdrag(null); setOver(null) } : r.note ? () => act.drag(null) : undefined}
          /* a child's highlight starts where its branch ends, so it never covers the tree lines */
          style={r.depth ? { marginLeft: BX[r.depth - 1] + 10, width: `calc(100% - ${BX[r.depth - 1] + 10}px)`, paddingLeft: 6 } : { paddingLeft: PAD[0] }}
          onClick={r.go ?? (r.fold ? () => toggle(r.fold!) : undefined)}
          onDragOver={droppable || slot ? (e) => {
            e.preventDefault(); setOver(r.key)
            if (slot) { const b = e.currentTarget.getBoundingClientRect(); setAfter(e.clientY > b.top + b.height / 2) }
          } : undefined}
          onDragLeave={droppable || slot ? () => setOver(null) : undefined}
          onDrop={droppable ? (e) => { e.preventDefault(); setOver(null); move(e.dataTransfer.getData('text/stash-note'), r.drop ?? null) }
            : slot ? (e) => { e.preventDefault(); setOver(null); setFdrag(null); placeFolder(fdrag!, r.folder!, after) } : undefined}
        >
          {r.icon ? <Icon d={r.icon} style={r.color ? { color: r.color } : undefined} /> : !r.note && <span style={{ width: 16 }} />}
          <span className="one">{r.label}</span>
          {r.n !== undefined && r.n !== '' && <span className={'n' + (r.late ? ' late' : '')}>{r.n}</span>}
        </button>
        )}
      </div>
    )
  }
  return (
    <nav aria-label="Sidebar" aria-hidden={off} className={'side scroll' + (off ? ' off' : '')}>
      {(() => {
        const lines: Lines = { vert: new Map(), hooks: [] }
        const rows = flatten(tree, s.ui.fold, lines)
        const h = rows.length * ROW + rows.filter((r) => r.mt).length * GAP
        return (
          <div style={{ position: 'relative', flex: 'none' }}>
            <svg className="tr" width="100" height={h} aria-hidden="true"><path d={treePath(lines)} /></svg>
            {rows.map(row)}
          </div>
        )
      })()}
      <div style={{ flex: 1, minHeight: 16 }} />
      {bottom.map((b) => row({ ...b, depth: 0, d: '', open: true }))}
      {fmenu && (() => {
        const f = s.doc.folders.find((x) => x.id === fmenu.id)
        if (!f) return null
        const shown = folderColorKey(s.doc, f.id)
        return (
          <Menu at={fmenu} onClose={() => setFmenu(null)}>
            <button type="button" role="menuitem" onClick={() => { setEditing(f.id); setFmenu(null) }}><Icon d={Pencil} size={15} />Rename</button>
            {!f.parent && <button type="button" role="menuitem" onClick={() => { setUi({ fold: { ...s.ui.fold, folders: false } }); setEditing(addFolder(f.id)); setFmenu(null) }}><Icon d={FolderPlus} size={15} />New folder inside</button>}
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
          </Menu>
        )
      })()}
    </nav>
  )
}

function Rail({ s, off, act }: { s: State, off: boolean, act: RowActions }) {
  const bots = useHasBots(s.auth)
  const [pop, setPop] = useState<{ kind: 'inbox' | 'folders' | 'tags', x: number, y: number } | null>(null)
  // beside the icon it belongs to; the mousedown stops here, or the menu closes and the click opens it again
  const opens = (kind: 'inbox' | 'folders' | 'tags', label: string, d: LucideIcon, on: boolean) => (
    <button type="button" className={'icon' + (pop?.kind === kind || on ? ' on' : '')} aria-label={label} title={label} aria-haspopup="menu" style={{ width: 36, height: 36 }}
      onMouseDown={(e) => { if (pop?.kind === kind) e.stopPropagation() }}
      onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setPop(pop?.kind === kind ? null : { kind, x: r.right + 8, y: r.top }) }}><Icon d={d} size={18} /></button>
  )
  const notes = live(s.doc).filter((n) => !n.done).sort((a, b) => titleOf(a).localeCompare(titleOf(b)))
  const rows: { k: string, label: string, d?: LucideIcon, color?: string, depth?: number, go?: () => void }[] = []
  const put = (list: Note[], depth: number) => list.forEach((n) => rows.push({ k: n.id, label: titleOf(n) || 'Untitled', depth, go: () => act.go(n.id) }))
  if (pop?.kind === 'inbox') put(notes.filter(homeless(s.doc)), 0)
  const walk = (parent: string | null, depth: number) => sortFolders(s.doc.folders.filter((f) => (f.parent ?? null) === parent)).forEach((f) => {
    rows.push({ k: f.id, label: f.name, d: P.folder, color: folderColor(s.doc, f.id), depth }); walk(f.id, depth + 1); put(notes.filter((n) => n.folder === f.id), depth + 1)
  })
  if (pop?.kind === 'folders') walk(null, 0)
  const v = s.view
  const btn = (label: string, d: LucideIcon, on: boolean, go: () => void) => (
    <button key={label} type="button" className={'icon' + (on ? ' on' : '')} aria-label={label} title={label} style={{ position: 'relative', width: 36, height: 36 }} onClick={() => { setPop(null); go() }}>
      <Icon d={d} size={18} />
    </button>
  )
  if (pop?.kind === 'tags') [...new Set(live(s.doc).flatMap((n) => factsOf(n).tags))].sort().forEach((t) => rows.push({ k: t, label: t, d: P.tag, go: () => setView({ kind: 'notes', folder: null, tag: t }) }))
  return (
    <nav aria-label="Sidebar" aria-hidden={off} className={'rail' + (off ? ' off' : '')}>
      {btn('New', Plus, false, () => act.add(null))}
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
  const [month, setMonth] = useState((value ?? today).slice(0, 7))
  const typed = q.trim() ? parseDay(q) : null
  const pick = (d: string | null) => { onPick(d); onClose() }
  const first = new Date(month + '-01T12:00:00')
  const lead = (first.getDay() + 6) % 7
  const len = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate()
  const days = Array.from({ length: Math.ceil((lead + len) / 7) * 7 }, (_, i) => { const d = new Date(first); d.setDate(1 - lead + i); return d.toISOString().slice(0, 10) })
  const step = (n: number) => { const d = new Date(first); d.setMonth(d.getMonth() + n); setMonth(d.toISOString().slice(0, 7)) }
  const quick: [string, string][] = [['Today', today], ['Tomorrow', resolveDay('tomorrow', today)!], ['Next week', resolveDay('nextweek', today)!]]
  return (
    <Menu at={at} onClose={onClose}>
      <div className="dpop">
        <input className="find" autoFocus placeholder="fri, 3 jan, 2w…" aria-label="Type a day" value={q} onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Escape') onClose(); if (e.key === 'Enter' && typed) pick(typed) }} />
        {q.trim()
          ? <button type="button" disabled={!typed} onClick={() => typed && pick(typed)}><Icon d={P.week} size={15} />{typed ? short(typed, { weekday: 'short', day: 'numeric', month: 'short', year: typed.slice(0, 4) === today.slice(0, 4) ? undefined : 'numeric' }) : 'No such day'}</button>
          : quick.map(([label, d]) => <button key={label} type="button" onClick={() => pick(d)}>{label}<span className="muted" style={{ marginLeft: 'auto', fontSize: 13 }}>{short(d, { weekday: 'short' })}</span></button>)}
        <hr />
        <div className="dhead">
          <b>{short(month + '-01', { month: 'long', year: 'numeric' })}</b>
          <button type="button" className="icon" aria-label="Previous month" onClick={() => step(-1)}><Icon d={ChevronLeft} size={15} /></button>
          <button type="button" className="icon" aria-label="Next month" onClick={() => step(1)}><Icon d={ChevronRight} size={15} /></button>
        </div>
        <div className="dgrid">
          {['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'].map((d) => <span key={d}>{d}</span>)}
          {days.map((d) => (
            <button key={d} type="button" onClick={() => pick(d)}
              className={(d.slice(0, 7) !== month ? 'out' : '') + (d === today ? ' now' : '') + (d === value ? ' on' : '')}>{+d.slice(8)}</button>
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

/* ---------- New: one box for a line in a note you keep, or a note of its own ---------- */
const LAST_KEY = 'stash8-add'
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
// what was being written when the box was closed without adding it
let draftText = ''
/** `folder`: opened from a folder's +, for a note in it. Otherwise it starts at the list of the project you are in. */
function NewBox({ s, folder, from, text: given, onClose, onMade }: { s: State, folder: string | null, from: string | null, text?: string, onClose: () => void, onMade: (id: string, folder: string | null) => void }) {
  const notes = useMemo(() => live(s.doc).filter((n) => !n.done), [s.doc])
  const [to, setTo] = useState<string | null>(() => {
    const last = notes.find((n) => n.id === localStorage.getItem(LAST_KEY))
    const f = folder ?? from
    if (!f) return last?.id ?? null
    const named = (t: string) => notes.find((n) => n.folder === f && titleOf(n).toLowerCase() === t)
    return (last?.folder === f ? last : named('ideas') ?? named('todo') ?? null)?.id ?? null
  })
  const [into, setInto] = useState<string | null>(folder ?? from)
  const [mode, setMode] = useState<'line' | 'note'>(folder || given || !to ? 'note' : 'line')
  const [text, setText_] = useState(given ?? draftText)
  const setText = (t: string) => { setText_(t); draftText = t }
  const [picking, setPicking] = useState(false)
  const [q, setQ] = useState('')
  const field = useRef<HTMLTextAreaElement>(null)
  const target = notes.find((n) => n.id === to)
  const ready = !!text.trim() && (mode === 'note' || !!target)
  const add = () => {
    if (!ready) return
    if (mode === 'line') { addTo(target!.id, text); try { localStorage.setItem(LAST_KEY, target!.id) } catch { /* private window */ } }
    else {
      const [title, ...rest] = text.trim().split('\n')
      onMade(create(title, into, rest.join('\n').trim()), into)
    }
    draftText = ''
    onClose()
  }
  const options = mode === 'line'
    ? notes.map((n) => ({ id: n.id as string | null, label: pathOf(s.doc, n), color: folderColor(s.doc, n.folder) }))
    : [{ id: null as string | null, label: 'Inbox', color: undefined as string | undefined }, ...s.doc.folders.map((f) => ({ id: f.id as string | null, label: folderPath(s.doc, f.id), color: folderColor(s.doc, f.id) }))]
  const words = q.toLowerCase().split(/\s+/).filter(Boolean)
  const shown = options.filter((o) => words.every((w) => o.label.toLowerCase().includes(w))).sort((a, b) => Number(!!a.id) - Number(!!b.id) || a.label.localeCompare(b.label))
  const choose = (id: string | null) => { if (mode === 'line') setTo(id); else setInto(id); setPicking(false); setQ(''); field.current?.focus() }
  const where = mode === 'line' ? (target ? pathOf(s.doc, target) : 'Choose a note') : into ? folderPath(s.doc, into) : 'Inbox'
  const turn = (m: 'line' | 'note') => { setMode(m); setPicking(false); setQ(''); field.current?.focus() }
  return (
    <Dialog label="New" className="newbox" onClose={onClose}>
      <div className="seg" role="group" aria-label="What to make">
        <button type="button" aria-pressed={mode === 'line'} className={mode === 'line' ? 'on' : ''} onClick={() => turn('line')}>Add to a note</button>
        <button type="button" aria-pressed={mode === 'note'} className={mode === 'note' ? 'on' : ''} onClick={() => turn('note')}>New note</button>
      </div>
      <textarea ref={field} autoFocus rows={3} aria-label={mode === 'line' ? 'What to add' : 'Title and text'} placeholder={mode === 'line' ? 'One line, or several' : 'Title'} value={text} onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); add() } }} />
      <div className="nb-foot">
        <button type="button" className="nb-to" aria-expanded={picking} onClick={() => setPicking(!picking)}>
          <Icon d={mode === 'note' && !into ? Inbox : P.folder} size={15} style={{ color: folderColor(s.doc, mode === 'line' ? target?.folder ?? null : into) }} /><span className="one">{where}</span><Icon d={ChevronRight} size={13} style={{ transform: picking ? 'rotate(90deg)' : undefined }} />
        </button>
        <button type="button" className="btn primary" disabled={!ready} onClick={add}>{mode === 'line' ? 'Add' : 'Create'}</button>
      </div>
      {picking && (
        <div className="nb-pick">
          <input className="find" autoFocus placeholder={mode === 'line' ? 'Find a note' : 'Find a folder'} aria-label={mode === 'line' ? 'Find a note' : 'Find a folder'} value={q} onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter' && shown[0]) { e.preventDefault(); choose(shown[0].id) } }} />
          <div className="opts">
            {shown.map((o) => <button key={o.id ?? 'inbox'} type="button" aria-pressed={o.id === (mode === 'line' ? to : into)} onClick={() => choose(o.id)}><Icon d={o.id ? P.folder : Inbox} size={15} style={{ color: o.color }} /><span className="one">{o.label}</span></button>)}
            {!shown.length && <p className="muted">Nothing by that name</p>}
          </div>
        </div>
      )}
    </Dialog>
  )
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
function NoteSheet({ s, note, focusRef, onBack }: { s: State, note: Note, focusRef: React.MutableRefObject<((end?: boolean) => void) | null>, onBack?: () => void }) {
  const [draft, setDraft] = useState('')
  const [hist, setHist] = useState(false)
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
            className="title" aria-label="Title" placeholder="Untitled" value={title} rows={1}
            onChange={(e) => setTitle(note.id, e.target.value.replace(/\s*\n\s*/g, ' '))}
            onFocus={() => { titleWas.current = title }}
            onBlur={relinkNow}
            onKeyDown={(e) => {
              const atEnd = e.currentTarget.selectionStart === e.currentTarget.value.length
              if (e.key === 'Enter' || (e.key === 'ArrowDown' && atEnd)) { e.preventDefault(); focusRef.current?.() }
            }}
          />
          <div className="props">
            <button type="button" className={'pc' + (note.done ? ' has' : '')} aria-pressed={!!note.done} onClick={() => setDone(note.id, !note.done)}>
              <Icon d={CircleCheck} size={14} />
              <span>Done</span>
            </button>
            <button type="button" className={'pc' + (note.folder ? ' has' : '')} aria-haspopup="menu" onClick={(e) => openPop('folder', e)}>
              <Icon d={P.folder} size={14} style={{ color: folderColor(s.doc, note.folder) }} />
              <span>{folderPath(s.doc, note.folder)}</span>
            </button>
            <button type="button" className={'pc' + (due ? (bucket(due) === 'over' ? ' has late' : ' has') : '')} aria-haspopup="menu" onClick={(e) => openPop('date', e)}>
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
            <input
              className="tagin" aria-label="Add a tag" placeholder="+ Tag" value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); addTag(note.id, draft); setDraft('') }
                else if (e.key === 'Escape') setDraft('')
              }}
            />
          </div>
          <Editor
            id={note.id}
            text={textOf(note)}
            onChange={(t) => setBody(note.id, `# ${title}\n\n${t}`)}
            onLink={openLink}
            onTag={(t) => setView({ kind: 'notes', folder: null, tag: t })}
            focusRef={focusRef}
          />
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
            <span>Edited {ago(note.edited)} · <button type="button" className="lnk" onClick={() => setHist(true)}>History</button> · Created {new Date(note.created).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })}</span>
            <span>{words(textOf(note))} words</span>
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

/** Subscriptions: what goes out (or comes in) each month, the next charge of each, edited in place. */
function SubsSheet({ s }: { s: State }) {
  const [kind, setKind] = useState<'expense' | 'income'>('expense')
  const [open, setOpen] = useState<string | null>(null)
  const list = s.doc.subs.filter((x) => x.kind === kind)
    .map((x) => ({ x, next: core.nextCharge(x) }))
    .sort((a, b) => (a.next ?? '9999').localeCompare(b.next ?? '9999') || a.x.name.localeCompare(b.x.name))
  const month = list.reduce((n, { x }) => n + core.monthlyCost(x), 0)
  const count = (k: string) => s.doc.subs.filter((x) => x.kind === k).length
  const today = TODAY(), monthEnd = today.slice(0, 8) + '31'
  const when = (next: string | null) => !next ? 'none' : bucket(next, today) !== 'later' ? 'week' : next <= monthEnd ? 'month' : 'later'
  const groups = (['week', 'month', 'later', 'none'] as const).map((key) => {
    const rows = list.filter((r) => when(r.next) === key)
    return { key, rows, label: { week: 'This week', month: 'Later this month', later: 'Later', none: 'No date' }[key], sum: rows.reduce((n, r) => n + r.x.cost, 0) }
  }).filter((g) => g.rows.length)
  return (
    <section className="sheet" aria-label="Subscriptions"><div className="sheet-scroll scroll">
      <div className="set">
        <div className="subs-head">
          <div>
            <h1>Subscriptions</h1>
            <p className="subs-total"><b>{money.format(month)}</b> a month · {money.format(month * 12)} a year</p>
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
            <div key={x.id} className="srow subedit">
              <label className="f wide">Name<input autoFocus={!x.name} value={x.name} placeholder="Netflix" onChange={(e) => updateSub(x.id, { name: e.target.value })} /></label>
              <label className="f">Cost<input type="number" inputMode="decimal" step="0.01" min="0" value={x.cost || ''} placeholder="0.00" onChange={(e) => updateSub(x.id, { cost: Math.max(0, Number(e.target.value) || 0) })} /></label>
              <label className="f">Every<select value={x.cycle} onChange={(e) => updateSub(x.id, { cycle: e.target.value as typeof x.cycle })}>{CYCLES.map((c) => <option key={c} value={c}>{c === 'weekly' ? 'Week' : c === 'monthly' ? 'Month' : c === 'quarterly' ? 'Quarter' : 'Year'}</option>)}</select></label>
              <label className="f">Next {kind === 'expense' ? 'charge' : 'payday'}<input type="date" value={x.due ?? ''} onChange={(e) => updateSub(x.id, { due: e.target.value || null })} /></label>
              <div className="f acts">
                <button type="button" className="btn" onClick={() => { if (!x.name.trim()) removeSub(x.id); setOpen(null) }}>Done</button>
                <button type="button" className="btn del" onClick={() => { removeSub(x.id); setOpen(null) }}>Delete</button>
              </div>
            </div>
              ) : (
                <button key={x.id} type="button" className="srow subrow" onClick={() => setOpen(x.id)}
                  title={x.cycle === 'monthly' ? undefined : `${money.format(core.monthlyCost(x))} a month`}>
                  <span className="one sname">{x.name || 'Untitled'}{x.was !== undefined && x.was < x.cost && <small className="up"> up from {money.format(x.was)}</small>}</span>
                  <span className="swhen">{next ? dayLabel(next) : ''}</span>
                  <span className="amt">{money.format(x.cost)}<small>{PER[x.cycle]}</small></span>
                </button>
              ))}
            </div>
          </div>
        ))}
        {!list.length && <p className="muted">{kind === 'expense' ? 'No subscriptions yet.' : 'No income yet.'}</p>}
        <button type="button" className="btn" style={{ alignSelf: 'flex-start' }} onClick={() => setOpen(addSub(kind))}>{kind === 'expense' ? 'Add subscription' : 'Add income'}</button>
      </div>
    </div></section>
  )
}

function OtherSheet({ s }: { s: State }) {
  const file = useRef<HTMLInputElement>(null)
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
  return (
    <section className="sheet" aria-label="Settings"><div className="sheet-scroll scroll">
      <div className="set">
        <h1>Settings</h1>
        <section>
          <h2>Appearance</h2>
          <div className="group">
            <div className="srow">
              <div className="lbl">Theme<small>System follows your Mac.</small></div>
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
              <div className="lbl">Export backup<small>{n} {n === 1 ? 'note' : 'notes'}, {s.doc.folders.length} folders and your subscriptions, as one file.</small></div>
              <button type="button" className="btn" onClick={exportDoc}>Export</button>
            </div>
            <div className="srow">
              <div className="lbl">Import backup<small>Replaces what is here. A Stash 7 file is converted, finished tasks left out.</small></div>
              <button type="button" className="btn" onClick={() => file.current?.click()}>Import…</button>
              <input ref={file} type="file" accept="application/json" hidden onChange={async (e) => {
                const f = e.target.files?.[0]
                if (f) importDoc(JSON.parse(await f.text()))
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
  const api = (method: string) => fetch('/api/claude-key', { method, credentials: 'same-origin' }).then((r) => r.json())
  useEffect(() => { void api('GET').then((j) => setKey(j.key)).catch(() => setKey(null)) }, [])
  if (key === undefined) return null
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
            {key && <button type="button" className="btn del" onClick={async () => { await api('DELETE'); setKey(null); toast('Claude key revoked') }}>Revoke</button>}
            <button type="button" className="btn" onClick={async () => { const j = await api('POST'); setToken(j.token); setKey(j.key) }}>{key ? 'Replace key' : 'Make a key'}</button>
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
  if (!user) return null
  return (
    <>
      <ClaudeKey />
      <section>
        <h2>Account</h2>
        <div className="group">
          <div className="srow">
            <div className="lbl">Signed in as {user}<small>Signing out here keeps your notes on the server; this device forgets them until you sign in again.</small></div>
            <button type="button" className="btn" onClick={async () => {
              await fetch('/api/logout', { method: 'POST', credentials: 'same-origin' }).catch(() => {})
              // this device's copy goes too: a signed-out Mac should not keep showing the notes
              for (const k of ['stash8', 'stash8-sync']) localStorage.removeItem(k)
              location.reload()
            }}>Sign out</button>
          </div>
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
  const openNote = (id: string) => { select(id); setReading(true) }
  const goNote = (id: string, folder: string | null) => { keepReading.current = true; setView(folder ? { kind: 'notes', folder, tag: null } : { kind: 'notes', folder: null, tag: null, only: 'inbox' }); select(id) }
  const [adding, setAdding] = useState<{ folder: string | null, text?: string } | null>(null)
  const actRef = useRef({ openNote, goNote, setMenu, setDragging, setAdding })
  actRef.current = { openNote, goNote, setMenu, setDragging, setAdding }
  const rowAct = useMemo<RowActions>(() => ({
    add: (folder) => { setDrawer(false); actRef.current.setAdding({ folder }) },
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
      else if (mod && e.key.toLowerCase() === 'n') { e.preventDefault(); rowAct.add(null) }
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
  }, [cur])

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
      if (at && (!st.q.trim() || now.some((n) => n.id === at))) { setQuery(''); openNote(at); setTimeout(() => editorFocus.current?.()) }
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
          <input ref={search} type="text" aria-label="Search notes" placeholder="Search" value={s.q}
            onChange={(e) => setQuery(e.target.value)} onKeyDown={onSearchKey} onFocus={() => setFocus(true)} onBlur={() => setFocus(false)} />
          <span className="hint">{q ? (v.kind === 'clips' ? '' : `${list.length} ${list.length === 1 ? 'note' : 'notes'}`) : !focus && <kbd className="cap">⌘F</kbd>}</span>
        </label>
        {s.sync === 'offline' && <span className="muted" style={{ flex: 'none', fontSize: 12, padding: '0 6px' }} title="Changes are kept on this device and go up when the server answers again">Offline</span>}
      </header>

      <div className="body">
        {narrow && drawer && <div className="scrim" onClick={() => setDrawer(false)} />}
        <Sidebar s={s} off={narrow ? !drawer : !s.ui.sidebar} dragging={dragging} act={rowAct} cur={cur?.id} />
        {!narrow && <Rail s={s} off={s.ui.sidebar} act={rowAct} />}
        <div className={'page' + (s.ui.sidebar ? '' : ' narrow') + (reading ? ' reading' : '')}>
          {v.kind === 'notes' && (
            <>
              {/* the notes are in the sidebar now: the list is for a search, a tag, and a phone's one column */}
              {(narrow || q || (v.kind === 'notes' && v.tag)) && <section className="list" aria-label="Notes">
                <div className="list-head"><b className="one">{listTitle}</b><span className="muted" style={{ fontSize: 13 }}>{list.length}</span>{narrow && <button type="button" className="btn" onClick={() => rowAct.add(v.folder)}>New</button>}</div>
                <div className="list-body scroll">
                  {list.map((n) => <NoteRow key={n.id} n={n} on={n.id === cur?.id} act={rowAct} folder={!n.folder ? undefined : v.kind === 'notes' && v.folder && !q ? (n.folder === v.folder ? undefined : s.doc.folders.find((x) => x.id === n.folder)?.name) : folderPath(s.doc, n.folder)} color={folderColor(s.doc, n.folder)} />)}
                  {!list.length && <p className="muted" style={{ margin: 0, padding: '8px 12px', fontSize: 14 }}>{q ? 'Nothing matches.' : 'No notes here yet.'}</p>}
                  {q && !q.startsWith('#') && <button type="button" className="make" onClick={() => setAdding({ folder: null, text: q })}><Icon d={Plus} size={15} /><span className="one">New note “{q}”</span></button>}
                </div>
                <div className={'keys' + (focus ? ' on' : '')}><span><b>⏎</b> open</span><span><b>↑↓</b> move</span><span><b>esc</b> clear</span></div>
              </section>}
              {cur ? <NoteSheet key={cur.id} s={s} note={cur} focusRef={editorFocus} onBack={narrow ? () => setReading(false) : undefined} />
                : <section className="sheet"><div className="plain"><div><h1>No note open</h1><p><button type="button" className="btn" onClick={() => rowAct.add(null)}>New</button></p></div></div></section>}
            </>
          )}
          {(v.kind === 'trash' || v.kind === 'subs' || v.kind === 'settings') && <OtherSheet s={s} />}
          {v.kind === 'clips' && <ClipsView q={s.q} />}
          {v.kind === 'writing' && <WritingSheet />}
          {v.kind === 'bots' && <BotsSheet onGone={toNotes} />}
        </div>
      </div>

      {adding && <NewBox s={s} folder={adding.folder} text={adding.text} from={v.kind === 'notes' ? cur?.folder ?? v.folder : null} onClose={() => setAdding(null)}
        onMade={(id, folder) => { goNote(id, folder); setTimeout(() => editorFocus.current?.(true)) }} />}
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

