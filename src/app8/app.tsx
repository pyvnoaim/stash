import { memo, useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal, flushSync } from 'react-dom'
import {
  AlignLeft, AtSign, Bot as BotIcon, Check as Tick, CircleCheck, Inbox, CalendarDays, ChevronLeft, ChevronRight, ClipboardList, Code, Copy, CornerUpLeft, SpellCheck2, ExternalLink, File as FileIcon, Orbit, Image as ImageIcon, Link2, ListX, Lock, Palette, Phone, Pin, PinOff, CreditCard, Ellipsis, Eye, EyeOff, FileText, FolderPlus, Pencil, Plus, Folder, Hash, History, PanelLeft, Search, Settings2, Trash2, X, type LucideIcon,
} from 'lucide-react'
import { dragFolder } from './sort.ts'
import { Board, cardOf, morph, sheetOf, type BoardActions } from './board.tsx'
import { Editor, type ChipClick, type LinesMove } from './editor.tsx'
import { linker, mentionIn, resolveDay } from '../lib/notes.ts'
import { clearTicked, found, snippet, initials } from '../lib/format.ts'
import { signIn } from './sync.ts'
import { AgentsSheet, useNeedYou } from './agents.tsx'
import { BotsSheet, useHasBots } from './bots.tsx'
import { Broke } from './broke.tsx'
import { SubsSheet } from './subs.tsx'
import { Mark } from './mark.tsx'
import { DueSheet, useToday } from './due.tsx'
import { SettingsSheet } from './settings.tsx'
import { TrashSheet } from './trash.tsx'
import { calm, EASE, fadeAway, turning, useGlide } from './motion.ts'
import { Toasts } from './toast.tsx'
import { appIcon, applyClip, clearClips, clipImage, copyClip, imageUrl, mac, onClips, pinClip, keepClip, leftClips, pasteClip, pasteTo, readClips, removeClip, removing, thumbUrl, type Clip } from './mac.ts'
import { WritingSheet } from './writing.tsx'
import {
  addFolder, boardOf, byPlace, dueNow, openIn, moveLines, pathOf, homeless, undoBodies, placeFolder, foldersIn, upOf, addTag, FOLDER_COLORS, folderColor, folderColorKey, setFolderColor, setDone, duplicate, factsOf, purge, toast, TODAY, bucket, closeToast, removeFolder, renameFolder, create, ago, dayLabel, folderPath, getState, live, move,
  linkMention, relinkAll, remove, removeTag, select, setBody, setDue, setQuery, setTitle, setUi, setView, tagsOf, titleOf,
  useStore, visibleNotes, type Folder as FolderRec, type Note, type State, type Tool, toSearch } from './store.ts'

/* ---------- icons: Lucide, one outline set, the stroke matched to the text beside it ---------- */
const P = {
  notes: FileText, week: CalendarDays, folder: Folder, tag: Hash,
  subs: CreditCard, trash: Trash2, settings: Settings2, search: Search, side: PanelLeft, x: X,
} satisfies Record<string, LucideIcon>
const Icon = ({ d: I, size = 16, w = 1.5, style }: { d: LucideIcon, size?: number, w?: number, style?: React.CSSProperties }) => (
  <I size={size} strokeWidth={w} aria-hidden="true" style={style} />
)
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
interface RowActions extends BoardActions { /** a note found by name or by link: its folder comes with it */ go: (id: string) => void }
const words = (s: string) => s.replace(/[#*[\]@>-]/g, ' ').split(/\s+/).filter(Boolean).length
/** the note's text without its title line */
const textOf = (n: Note) => { const i = n.body.indexOf('\n'); return i < 0 ? '' : n.body.slice(i + 1).replace(/^\n/, '') }

/* ---------- the sidebar: every folder; a click opens its canvas ---------- */
interface Node { title?: boolean, top?: boolean, group?: boolean, indent?: number, addLabel?: string, folder?: string, color?: string, add?: () => void, key: string, label: string, icon: LucideIcon | null, n?: number | string, on?: boolean, go?: () => void, mt?: boolean, drop?: string | null, head?: boolean, both?: boolean }
// the Bot page, restored for an account without one, hands back to Notes
const toNotes = () => setView({ kind: 'notes', folder: null, tag: null, only: 'inbox' })

/** A folder being named, not made before it has a name: in `parent`, or at the top after `after` (last without one). `wrap`: a folder that goes inside it. */
interface Draft { parent: string | null, after?: string, wrap?: string }
/** The field for it. Enter makes it and asks for the next, so a whole group is typed in one go; Tab and the button under it go inside the folder above, and back out. */
function NewFolder({ d, above, into, set }: { d: Draft, /** the folder it would go inside */ above?: FolderRec, into?: string, set: (d: Draft | null) => void }) {
  const field = useRef<HTMLInputElement>(null)
  useEffect(() => { field.current?.focus(); field.current?.closest('.fnew')?.scrollIntoView({ block: 'nearest' }) }, [d])
  const pressed = useRef(false)
  useEffect(() => {
    const down = () => { pressed.current = true }, up = () => { pressed.current = false }
    addEventListener('pointerdown', down, true); addEventListener('pointerup', up, true); addEventListener('pointercancel', up, true)
    return () => { removeEventListener('pointerdown', down, true); removeEventListener('pointerup', up, true); removeEventListener('pointercancel', up, true) }
  }, [])
  const make = (): Draft | null => {
    const el = field.current
    if (!el) return null
    const name = el.value.trim()
    el.value = ''   // closing the field blurs it, which must not make it twice
    if (!name) return null
    const id = addFolder(name, d.parent, d.after)
    if (!d.wrap) return d.parent ? d : { parent: null, after: id }
    placeFolder(d.wrap, id, 'in')
    return { parent: id }
  }
  /* Left by a click: it stays until that click is through, or the rows under it would jump up and the click miss its row.
     Before the row hears of it, so that another + can open the field anew. */
  const leave = () => {
    if (!document.hasFocus()) return
    const done = () => { off(); make(); set(null) }, soon = () => { setTimeout(() => { if (open) done() }) }
    let open = true
    const off = () => { open = false; removeEventListener('click', done, true); removeEventListener('pointerup', soon, true); removeEventListener('pointercancel', soon, true) }
    if (!pressed.current) { done(); return }
    addEventListener('click', done, true); addEventListener('pointerup', soon, true); addEventListener('pointercancel', soon, true)
  }
  const step: Draft | null = d.wrap ? null : d.parent ? { parent: null, after: d.parent } : above ? { parent: above.id } : null
  return (
    <div className="fnew" data-k="draft" style={{ paddingLeft: d.parent ? 42 : 16 }}>
      <input ref={field} className="rename" autoFocus aria-label={into ? `New folder in ${into}` : d.wrap ? 'New group' : 'New folder'} placeholder={d.wrap ? 'Name of the group' : into ? `Folder in ${into}` : 'Folder name'}
        onBlur={leave}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return
          if (e.key === 'Enter') set(make())
          else if (e.key === 'Escape') { e.currentTarget.value = ''; set(null) }
          else if (e.key === 'Tab' && step && e.shiftKey === !!d.parent) { e.preventDefault(); set(step) }
        }} />
      <div>
        {step && <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => { set(step); field.current?.focus() }}><kbd className="cap">{d.parent ? '⇧⇥' : '⇥'}</kbd><span className="one">{d.parent ? 'Outside' : `Inside ${above!.name}`}</span></button>}
        <button type="button" className="next" onMouseDown={(e) => e.preventDefault()} onClick={() => { set(make()); field.current?.focus() }}><kbd className="cap">⏎</kbd>Next</button>
      </div>
    </div>
  )
}

/** A note over its canvas. Closed it goes back into its card (`morph`); gone any other way, to another folder or page, it fades, but not under what is being searched. */
function Over({ close, children }: { close: () => void, children: React.ReactNode }) {
  const el = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => { const e = el.current!; return () => { if (!turning.on && !getState().q) fadeAway(e, {}, 160) } }, [])
  return <div ref={el} className="note-over" onMouseDown={(e) => { if (e.target === e.currentTarget) close() }}>{children}</div>
}

/** Which folders are headings, and what is left to do in each. */
function tally(doc: State['doc'], notes: Note[]) {
  const heads = new Set(doc.folders.map((f) => f.parent)), left = new Map<string, number>()
  for (const n of notes) if (n.folder) left.set(n.folder, (left.get(n.folder) ?? 0) + openIn(n))
  return { heads, left }
}
function Sidebar({ s, off, dragging, act, cur, into }: { into: string | null, s: State, off: boolean, dragging: string | null, act: RowActions, cur?: string }) {
  const bots = useHasBots(s.auth)
  const hidden = s.ui.off ?? []
  const waiting = useNeedYou(!hidden.includes('agents'))
  const today = useToday()
  const due = useMemo(() => dueNow(s.doc, today).length, [s.doc, today])
  const [over, setOver] = useState<string | null>(null)
  // the folder being named right now, and the one a right-click is about
  const [editing, setEditing] = useState<string | null>(null)
  const [fmenu, setFmenu] = useState<{ id: string, x: number, y: number } | null>(null)
  const v = s.view
  // finished notes are left out
  const notes = useMemo(() => live(s.doc).filter((n) => !n.done), [s.doc])
  const isHomeless = homeless(s.doc)
  const curNote = v.kind === 'notes' ? s.doc.notes.find((n) => n.id === cur) : undefined
  // the folder on screen, as its canvas or by the note open from it
  const home = v.kind === 'board' ? v.folder ?? 'inbox' : !curNote ? null : isHomeless(curNote) ? 'inbox' : curNote.folder
  /* Like Things: a folder with others in it is a heading over them, and one that has notes but nothing
     left to do in them waits behind a row at the end. */
  const { heads, left } = tally(s.doc, notes)
  const [draft, setDraft] = useState<Draft | null>(null)
  if (draft?.parent) heads.add(draft.parent)   // it stands as the heading it is about to be
  // a right-click beside the folders
  const [smenu, setSmenu] = useState<{ x: number, y: number } | null>(null)
  const folderRow = (f: FolderRec, depth: number, n?: number | string): Node => {
    const title = heads.has(f.id) && !depth
    return { key: f.id, folder: f.id, color: folderColor(s.doc, f.id), title, label: f.name, icon: null, drop: f.id, add: () => (title ? setDraft({ parent: f.id }) : act.add(f.id)), addLabel: title ? `New folder in ${f.name}` : `New note in ${f.name}`, n, on: home === f.id, top: !depth, indent: title ? 22 : 48 + 16 * Math.max(0, depth - 1), go: () => act.folder(f.id) }
  }
  const tops = foldersIn(s.doc.folders, null), above = draft && !draft.parent ? tops.find((f) => f.id === draft.after) ?? tops.at(-1) : undefined
  const field: Node = { key: 'draft', label: '', icon: null }
  const folders = (parent: string | null, depth = 0): Node[] => foldersIn(s.doc.folders, parent).flatMap((f, i, all) =>
    [{ ...folderRow(f, depth, left.get(f.id) || undefined), group: !depth && i > 0 && (heads.has(f.id) || heads.has(all[i - 1].id)) }, ...folders(f.id, depth + 1), ...(draft && f.id === (draft.parent ?? above?.id) ? [field] : [])])
  const rows: Node[] = [
    { key: 'new', label: into ? `New in ${s.doc.folders.find((f) => f.id === into)?.name}` : 'New note', icon: Plus, both: true, go: () => act.add(into) },
    // only while something is late or due today, or while its page is open
    ...(due || v.kind === 'due' ? [{ key: 'due', label: 'Due', icon: P.week, both: true, n: due || undefined, on: v.kind === 'due', go: () => setView({ kind: 'due' }) }] : []),
    { key: 'inbox', label: 'Inbox', icon: Inbox, both: true, drop: null, n: notes.filter(isHomeless).length || undefined, on: home === 'inbox', go: () => act.folder(null) },
    { key: 'folders', label: 'Folders', icon: null, head: true, mt: true, add: () => setDraft({ parent: null }) },
    ...folders(null), ...(draft && !tops.length ? [field] : []),
  ]
  const bottom: Node[] = [
    // what was copied on this Mac: only in the Mac app, where there is a clipboard to watch
    ...(mac ? [{ key: 'clips', label: 'Clipboard', icon: ClipboardList, on: v.kind === 'clips', go: () => setView({ kind: 'clips' }) }] : []),
    // the fixes kept from checking writing (⌥⌘E, or the pill while typing): Mac only, like the clipboard
    ...(mac ? [{ key: 'writing', label: 'Writing', icon: SpellCheck2, on: v.kind === 'writing', go: () => setView({ kind: 'writing' }) }] : []),
    // the Claude Code sessions open on this Mac; the number is how many wait for an answer
    ...(mac ? [{ key: 'agents', label: 'Agents', icon: Orbit, n: waiting || undefined, on: v.kind === 'agents', go: () => setView({ kind: 'agents' }) }] : []),
    // the owner's paper trading bot, on every device; the server answers only for that account
    ...(bots ? [{ key: 'bots', label: 'Bot', icon: BotIcon, on: v.kind === 'bots', go: () => setView({ kind: 'bots' }) }] : []),
    { key: 'subs', label: 'Subscriptions', icon: P.subs, on: v.kind === 'subs', go: () => setView({ kind: 'subs' }) },
    { key: 'trash', label: 'Trash', icon: P.trash, on: v.kind === 'trash', go: () => setView({ kind: 'trash' }) },
    { key: 'settings', label: 'Settings', icon: P.settings, on: v.kind === 'settings', go: () => setView({ kind: 'settings' }) },
  ].filter((r) => !hidden.includes(r.key as Tool))
  const side = useRef<HTMLElement>(null)
  useGlide(side, rows.map((r) => r.key + (r.group ? '+' : '')).join())
  const row = (r: Node): React.ReactNode => {
    if (r.key === 'draft' && draft) return <NewFolder key="draft" d={draft} above={above} into={s.doc.folders.find((f) => f.id === draft.parent)?.name} set={setDraft} />
    const droppable = dragging && r.drop !== undefined
    const Tag = (r.head ? 'div' : 'button') as 'button'
    const indent = r.indent ?? 22   // 48 is where the text beside a 16px icon begins
    return (
      <div key={r.key} data-k={bottom.some((b) => b.key === r.key) ? undefined : r.key} className={'row' + (r.head ? ' label' : '') + (r.folder && r.on ? ' opened' : '') + (r.mt ? ' gap' : '') + (r.group ? ' fold-gap' : '') + (r.title ? ' fold-top' : '') + (r.both ? ' both' : '')}
        onContextMenu={r.folder && editing !== r.key ? (e) => { e.preventDefault(); setSmenu(null); setFmenu({ id: r.folder!, x: e.clientX, y: e.clientY }) } : undefined}>
        {r.add && <button type="button" className="add" aria-label={r.addLabel ?? 'New folder'} title={r.addLabel ?? 'New folder'} onClick={r.add}><Icon d={Plus} size={14} w={1.75} /></button>}
        {r.folder && <button type="button" className={'add more' + (fmenu?.id === r.folder ? ' on' : '')} aria-label={`Rename, colour or delete ${r.label}`} title="Rename, colour, delete" aria-haspopup="menu"
          onMouseDown={(e) => { if (fmenu?.id === r.folder) e.stopPropagation() }}
          onClick={(e) => { const b = e.currentTarget.getBoundingClientRect(); setFmenu(fmenu?.id === r.folder ? null : { id: r.folder!, x: b.left, y: b.bottom + 4 }) }}><Icon d={Ellipsis} size={14} w={1.75} /></button>}
        {editing === r.key && r.folder ? (
          <>
          <input
            className="rename" style={{ marginLeft: indent - 6 }} aria-label="Folder name" autoFocus defaultValue={r.label}
            onFocus={(e) => e.target.select()}
            onBlur={(e) => { renameFolder(r.folder!, e.target.value); setEditing(null) }}
            onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); else if (e.key === 'Escape') setEditing(null) }}
          />
          </>
        ) : (
        <Tag
          type={r.head ? undefined : 'button'}
          data-folder={r.folder ?? (r.key === 'inbox' ? '' : undefined)}
          className={'nav' + (r.on ? ' on' : '') + (r.head ? ' head' : '') + (droppable && over === r.key ? ' drop' : '')}
          data-child={r.folder && !r.top ? '1' : undefined}
          onPointerDown={r.folder ? (e) => dragFolder(e, r.folder!, (g) => placeFolder(r.folder!, g.target, g.at)) : undefined}
          style={{ paddingLeft: indent }}
          onClick={r.go} onDoubleClick={r.folder ? () => setEditing(r.folder!) : undefined}
          onDragOver={droppable ? (e) => { e.preventDefault(); setOver(r.key) } : undefined}
          onDragLeave={droppable ? () => setOver(null) : undefined}
          onDrop={droppable ? (e) => { e.preventDefault(); setOver(null); act.drag(null); move(e.dataTransfer.getData('text/stash-note'), r.drop ?? null) } : undefined}
        >
          {r.icon && <Icon d={r.icon} />}
          {r.folder && !r.title && <i className="dot" style={{ left: indent - 21, background: r.color }} />}
          <span className="one">{r.label}</span>
          {r.n !== undefined && <span className="n">{r.n}</span>}
        </Tag>
        )}
      </div>
    )
  }
  return (
    <nav ref={side} aria-label="Sidebar" aria-hidden={off} className={'side scroll' + (off ? ' off' : '')}
      onContextMenu={(e) => { if (e.defaultPrevented || !e.currentTarget.contains(e.target as HTMLElement) || (e.target as HTMLElement).closest('input, .both')) return; e.preventDefault(); setFmenu(null); setSmenu({ x: e.clientX, y: e.clientY }) }}>
      {rows.map(row)}
      <div style={{ flex: 1, minHeight: 16 }} />
      {bottom.map((b) => row({ ...b, both: true }))}
      {smenu && createPortal(
        <Menu at={smenu} onClose={() => setSmenu(null)}>
          <button type="button" role="menuitem" onClick={() => { setDraft({ parent: null }); setSmenu(null) }}><Icon d={FolderPlus} size={15} />New folder</button>
          <button type="button" role="menuitem" onClick={() => { act.add(into); setSmenu(null) }}><Icon d={Plus} size={15} /><span className="one">{rows[0].label}</span></button>
        </Menu>, document.body)}
      {fmenu && (() => {
        const f = s.doc.folders.find((x) => x.id === fmenu.id)
        if (!f) return null
        const shown = folderColorKey(s.doc, f.id), up = upOf(s.doc.folders, f), goals = tops.filter((x) => heads.has(x.id) && x.id !== up)
        // out of the sidebar: a phone's drawer would cut it off at its edge
        return createPortal(
          <Menu at={fmenu} onClose={() => setFmenu(null)}>
            <button type="button" role="menuitem" onClick={() => { act.add(f.id); setFmenu(null) }}><Icon d={Plus} size={15} />New note</button>
            <button type="button" role="menuitem" onClick={() => { setDraft({ parent: up ?? f.id }); setFmenu(null) }}><Icon d={FolderPlus} size={15} /><span className="one">{up ? `New folder in ${s.doc.folders.find((x) => x.id === up)?.name}` : 'New folder inside'}</span></button>
            <button type="button" role="menuitem" onClick={() => { setEditing(f.id); setFmenu(null) }}><Icon d={Pencil} size={15} />Rename</button>
            {/* the way there without a mouse to drag it with; a folder with others inside stays where it is */}
            {!heads.has(f.id) && <>
              <hr />
              <div className="lab">Move to</div>
              {goals.map((g) => <button key={g.id} type="button" role="menuitem" onClick={() => { placeFolder(f.id, g.id, 'in'); setFmenu(null) }}><Icon d={P.folder} size={15} style={{ color: folderColor(s.doc, g.id) }} /><span className="one">{g.name}</span></button>)}
              <button type="button" role="menuitem" onClick={() => { setDraft({ parent: null, after: up ?? f.id, wrap: f.id }); setFmenu(null) }}><Icon d={FolderPlus} size={15} />New group…</button>
              {up && <button type="button" role="menuitem" onClick={() => { placeFolder(f.id, tops.at(-1)!.id, true); setFmenu(null) }}><Icon d={X} size={15} />No group</button>}
            </>}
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
  const has = (t: Tool) => !s.ui.off?.includes(t)
  const bots = useHasBots(s.auth)
  const today = useToday()
  const late = useMemo(() => dueNow(s.doc, today), [s.doc, today]), due = late.length
  const [pop, setPop] = useState<{ kind: 'folders' | 'tags', x: number, y: number } | null>(null)
  // beside the icon it belongs to; the mousedown stops here, or the menu closes and the click opens it again
  const opens = (kind: 'folders' | 'tags', label: string, d: LucideIcon, on: boolean) => (
    <button type="button" className={'icon' + (pop?.kind === kind || on ? ' on' : '')} aria-label={label} title={label} aria-haspopup="menu" 
      onMouseDown={(e) => { if (pop?.kind === kind) e.stopPropagation() }}
      onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setPop(pop?.kind === kind ? null : { kind, x: r.right + 8, y: r.top }) }}><Icon d={d} size={16} /></button>
  )
  const notes = live(s.doc).filter((n) => !n.done).sort(byPlace)
  // the sidebar's folders, in its order: not its headings
  const { heads, left } = tally(s.doc, notes)
  const groups = foldersIn(s.doc.folders, null).map((f) => heads.has(f.id) ? foldersIn(s.doc.folders, f.id) : [f])
  const dots = groups.flatMap((g, i) => g.map((f, j) => ({ f, gap: !j && i > 0 && (g.length > 1 || groups[i - 1].length > 1) })))
  const names = initials(dots.map((d) => d.f.name))
  const rows: { k: string, label: string, d?: LucideIcon, color?: string, depth?: number, go?: () => void }[] = []
  const put = (list: Note[], depth: number) => list.forEach((n) => rows.push({ k: n.id, label: titleOf(n) || 'Untitled', d: P.notes, depth, go: () => act.go(n.id) }))
  const walk = (parent: string | null, depth: number) => foldersIn(s.doc.folders, parent).forEach((f) => {
    rows.push({ k: f.id, label: f.name, d: P.folder, color: folderColor(s.doc, f.id), depth, go: () => act.folder(f.id) }); walk(f.id, depth + 1); put(notes.filter((n) => n.folder === f.id), depth + 1)
  })
  if (pop?.kind === 'folders') walk(null, 0)
  const v = s.view
  // a search result dropped on it; a card is dropped by the canvas itself, which looks for data-folder
  const takes = (folder: string | null) => ({
    onDragOver: (e: React.DragEvent) => { if (e.dataTransfer.types.includes('text/stash-note')) { e.preventDefault(); e.currentTarget.classList.add('drop') } },
    onDragLeave: (e: React.DragEvent) => e.currentTarget.classList.remove('drop'),
    onDrop: (e: React.DragEvent) => { e.preventDefault(); e.currentTarget.classList.remove('drop'); act.drag(null); move(e.dataTransfer.getData('text/stash-note'), folder) },
  })
  // the open folder's tile in sight, where they are more than fit
  const tiles = useRef<HTMLDivElement>(null)
  useEffect(() => { if (!off) tiles.current?.querySelector('.on')?.scrollIntoView({ block: 'nearest' }) }, [off, into])
  const btn = (label: string, d: LucideIcon, on: boolean, go: () => void, badge?: React.ReactNode, folder?: string) => (
    <button key={label} type="button" className={'icon both' + (on ? ' on' : '')} data-folder={folder} {...(folder === undefined ? {} : takes(folder || null))} aria-label={label} title={label} onClick={() => { setPop(null); go() }}>
      <Icon d={d} size={16} />{badge}
    </button>
  )
  if (pop?.kind === 'tags') [...new Set(live(s.doc).flatMap((n) => factsOf(n).tags))].sort().forEach((t) => rows.push({ k: t, label: t, d: P.tag, go: () => setView({ kind: 'notes', folder: null, tag: t }) }))
  return (
    <nav aria-label="Sidebar" aria-hidden={off} className={'rail' + (off ? ' off' : '')}>
      {btn('New note', Plus, false, () => act.add(into))}
      {(due > 0 || v.kind === 'due') && btn(due ? `Due, ${due}` : 'Due', P.week, v.kind === 'due', () => setView({ kind: 'due' }), due > 0 && <b className={'badge' + (late[0].due < today ? ' late' : '')}>{due}</b>)}
      {btn('Inbox', Inbox, v.kind === 'notes' ? v.only === 'inbox' : v.kind === 'board' && !v.folder, () => act.folder(null), undefined, '')}
      {opens('folders', 'Folders', P.folder, (v.kind === 'notes' || v.kind === 'board') && !!v.folder && !dots.some((d) => d.f.id === into))}
      {opens('tags', 'Tags', P.tag, v.kind === 'notes' && !!v.tag)}
      <div ref={tiles} className="dots">
        {dots.map(({ f, gap }, i) => { const n = left.get(f.id), label = f.name + (n ? `, ${n} open` : ''); return (
          <button key={f.id} type="button" data-folder={f.id} className={'icon' + (gap ? ' gap' : '') + ((v.kind === 'notes' || v.kind === 'board') && into === f.id ? ' on' : '')} aria-label={label} title={label}
            style={{ '--c': folderColor(s.doc, f.id) } as React.CSSProperties} onClick={() => { setPop(null); act.folder(f.id) }}
            {...takes(f.id)}><i>{names[i]}</i></button>) })}
      </div>
      {mac && btn('Clipboard', ClipboardList, v.kind === 'clips', () => setView({ kind: 'clips' }))}
      {mac && has('writing') && btn('Writing', SpellCheck2, v.kind === 'writing', () => setView({ kind: 'writing' }))}
      {mac && has('agents') && btn('Agents', Orbit, v.kind === 'agents', () => setView({ kind: 'agents' }))}
      {bots && has('bots') && btn('Bot', BotIcon, v.kind === 'bots', () => setView({ kind: 'bots' }))}
      {has('subs') && btn('Subscriptions', P.subs, v.kind === 'subs', () => setView({ kind: 'subs' }))}
      {btn('Trash', P.trash, v.kind === 'trash', () => setView({ kind: 'trash' }))}
      {btn('Settings', P.settings, v.kind === 'settings', () => setView({ kind: 'settings' }))}
      {pop && (
        <Menu at={pop} onClose={() => setPop(null)}>
          <div className="opts jump">
            {rows.map((r) => (r.go
              ? <button key={r.k} type="button" role="menuitem" style={{ paddingLeft: 8 + (r.depth ?? 0) * 14 }} onClick={() => { setPop(null); r.go!() }}>{r.d && <Icon d={r.d} size={15} style={{ color: r.color }} />}<span className="one">{r.label}</span></button>
              : null))}
            {!rows.length && <p className="muted" style={{ margin: 0, padding: '6px 8px', fontSize: 13 }}>Nothing here.</p>}
          </div>
        </Menu>
      )}
    </nav>
  )
}

/* ---------- a menu at the pointer, closed by any click elsewhere ---------- */
function Menu({ at, onClose, children }: { at: { x: number, y: number, up?: boolean }, onClose: () => void, children: React.ReactNode }) {
  useEffect(() => {
    const close = () => onClose()
    // a field in the menu has its own Esc (it may only step back)
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape' && !(e.target as HTMLElement).closest?.('input')) onClose() }
    addEventListener('mousedown', close); addEventListener('blur', close); addEventListener('keydown', esc)
    return () => { removeEventListener('mousedown', close); removeEventListener('blur', close); removeEventListener('keydown', esc) }
  }, [onClose])
  // kept on screen: measured once drawn, then nudged in from the right and bottom edges. `up` stands it on `at` instead
  const ref = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState(at)
  useLayoutEffect(() => {
    const e = ref.current!, x = Math.max(8, Math.min(at.x, innerWidth - e.offsetWidth - 8)), y = Math.max(8, Math.min(at.y, innerHeight - e.offsetHeight - 8))
    setPos({ x, y })
    // out of the spot that was clicked
    e.style.transformOrigin = `${at.x - x}px ${at.up ? '100%' : at.y - y + 'px'}`
    if (!calm()) e.animate([{ opacity: 0, transform: 'scale(0.95)' }, { opacity: 1, transform: 'none' }], { duration: 150, easing: EASE })
  }, [at])
  useLayoutEffect(() => { const e = ref.current!; return () => fadeAway(e, {}, 90) }, [])
  return <div ref={ref} className="menu" role="menu" style={at.up ? { left: pos.x, bottom: innerHeight - at.y } : { left: pos.x, top: pos.y }} onMouseDown={(e) => e.stopPropagation()}>{children}</div>
}

/** Every folder in the sidebar's order, each sub-folder under its parent, with a field to find one. */
function FolderList({ s, id, onDone, onEscape }: { s: State, id: string, onDone: () => void, onEscape?: () => void }) {
  const here = s.doc.notes.find((n) => n.id === id)?.folder ?? null
  const [q, setQ] = useState('')
  const rows: { id: string | null, name: string, depth: number }[] = [{ id: null, name: 'No folder', depth: 0 }]
  const walk = (parent: string | null, depth: number) => foldersIn(s.doc.folders, parent).forEach((f) => { rows.push({ id: f.id, name: f.name, depth }); walk(f.id, depth + 1) })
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
      <div className="dpop" onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); onClose() } }}>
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
function NoteMenu({ s, at, id, onDelete, onClose }: { onDelete: (id: string) => void, s: State, at: { x: number, y: number }, id: string, onClose: () => void }) {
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
      <button type="button" role="menuitem" onMouseEnter={close} onClick={() => { void navigator.clipboard?.writeText(`[[${linker(s.doc).ref(note!)}]]`); toast('Link copied'); onClose() }}><Icon d={Link2} size={15} />Copy link</button>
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
      <button type="button" role="menuitem" className="del" onMouseEnter={close} onClick={() => { onDelete(id); onClose() }}><Icon d={P.trash} size={15} />Delete note</button>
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
function NoteSheet({ s, note, find, focusRef, onBack, onClose }: { /** Set where it lies over its folder's canvas. */ onClose?: () => void, s: State, note: Note, find: { q: string, line?: number } | null, focusRef: React.MutableRefObject<((end?: boolean) => void) | null>, onBack?: () => void }) {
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
  const links = useMemo(() => linker(s.doc), [s.doc])
  const back = live(s.doc).filter((n) => n.id !== note.id && factsOf(n).links.some((t) => links.to(t).includes(note)))
  // notes that name this one without linking it; none when notes share its title, as the word says nothing about which
  // ponytail: scans every note on each edit, the cheap includes() first; index words if it ever lags
  const mentions = useMemo(() => links.shared(note) ? [] : live(s.doc).filter((n) => n.id !== note.id && !back.includes(n) && factsOf(n).lower.includes(title.toLowerCase()) && mentionIn(n.body, title)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [s.doc, note.id, title])
  const [refs, setRefs] = useState<{ x: number, y: number, up: true } | null>(null)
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
    const hit = links.to(t)[0]
    if (hit) { select(hit.id); return }
    // a path whose note is gone: made again in that folder, not under the whole path as its title
    const at = s.doc.folders.map((f) => ({ id: f.id, pre: folderPath(s.doc, f.id) + ' / ' }))
      .filter((f) => t.toLowerCase().startsWith(f.pre.toLowerCase())).sort((a, b) => b.pre.length - a.pre.length)[0]
    if (at) create(t.slice(at.pre.length), at.id); else create(t)
  }
  return (
    <article className="sheet note" aria-label="Note">
      {onClose && <button type="button" className="icon note-x" aria-label="Close" title="Close (Esc)" onClick={onClose}><Icon d={X} size={16} /></button>}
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
      </div>
      <footer className="statbar">
        {back.length + mentions.length > 0 && (
          <button
            type="button" className="pc" aria-haspopup="menu" aria-expanded={!!refs}
            // or the menu closes on the way down and the click opens it again
            onMouseDown={(e) => { if (refs) e.nativeEvent.stopPropagation() }}
            onClick={(e) => { const at = e.currentTarget.getBoundingClientRect(); setRefs(refs ? null : { x: at.left, y: at.top - 6, up: true }) }}
          >
            <Icon d={CornerUpLeft} size={14} />
            <span>{[back.length && `${back.length} ${back.length === 1 ? 'link' : 'links'}`, mentions.length && `${mentions.length} ${mentions.length === 1 ? 'mention' : 'mentions'}`].filter(Boolean).join(', ')}</span>
          </button>
        )}
        <span style={{ flex: 1 }} />
        {count > 0 && <span className="nc">{count} {count === 1 ? 'word' : 'words'}</span>}
        <button type="button" className="pc" title={`Older versions. Created ${new Date(note.created).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })}`} aria-label={`Older versions, edited ${ago(note.edited)}`} aria-haspopup="dialog" onClick={() => setHist(true)}><Icon d={History} size={14} /><span>{ago(note.edited)}</span></button>
      </footer>
      {refs && back.length + mentions.length > 0 && (
        <Menu at={refs} onClose={() => setRefs(null)}>
          <div className="opts scroll refs">
            {back.length > 0 && <div className="lab">Linked from</div>}
            {back.map((b) => <button key={b.id} type="button" role="menuitem" onClick={() => select(b.id)}><Icon d={P.notes} size={14} /><span className="one">{titleOf(b) || 'Untitled'}</span></button>)}
            {mentions.length > 0 && <div className="lab">Mentioned in</div>}
            {mentions.map((m) => (
              <div key={m.id} className="ref">
                <button type="button" role="menuitem" onClick={() => select(m.id)}><Icon d={P.notes} size={14} /><span className="one">{titleOf(m) || 'Untitled'}</span></button>
                <button type="button" role="menuitem" className="mk" title="Make it a link to this note" aria-label={`Make it a link in ${titleOf(m) || 'Untitled'}`} onClick={() => linkMention(m.id, note)}><Icon d={Link2} size={14} /></button>
              </div>
            ))}
          </div>
        </Menu>
      )}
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

export function AppIcon({ bundle, size = 16 }: { bundle?: string | null, size?: number }) {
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

const notCopied = (c: Clip) => toast(c.kind === 'file' ? `Not copied: ${c.paths ? 'one of these files' : 'the file'} was moved or deleted` : 'Not copied: it is no longer there')
const copyBack = async (c: Clip) => { if (await copyClip(c.id)) toast(c.kind === 'image' ? 'Picture copied' : 'Copied'); else notCopied(c) }
const pasteBack = async (c: Clip) => {
  const did = await pasteClip(c.id)
  if (did === 'copied') toast('Copied')
  else if (!did) notCopied(c)
}
/** One row, memoised on its clip: an arrow key redraws two of up to 1200, not all of them. */
const ClipRow = memo(function ClipRow({ c, on, secret, pick, enter }: { c: Clip, on: boolean, secret: boolean, pick: (id: string) => void, enter: (c: Clip) => Promise<void> }) {
  const k = kindOf(c)
  const host = k === 'link' ? URL.parse(c.text)?.hostname.replace(/^www\./, '') : null
  return (
    <button type="button" className={'item clip-row' + (on ? ' on' : '')} onClick={() => pick(c.id)} onFocus={() => pick(c.id)} onDoubleClick={() => void enter(c)}>
      {secret ? <span className="clip-icon"><Icon d={Lock} size={15} /></span>
        : thumbUrl(c) ? <img className="clip-thumb" src={thumbUrl(c)!} alt="" loading="lazy" />
        : k === 'color' ? <span className="clip-icon" style={{ background: c.text.trim() }} />
        : <span className="clip-icon"><Icon d={CLIP_ICON[k]} size={15} /></span>}
      <span className="clip-body">
        <span className={'clip-line' + (k === 'code' && !secret ? ' mono' : '')}>{secret ? 'Hidden: a code or a key' : k === 'image' ? 'Picture' : k === 'link' ? (c.title || host || c.text) : c.text}</span>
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
  const [, redraw] = useState(0)
  const shown = (clips ?? []).filter((c) => !removing.has(c.id) && (filter === 'all' || filterOf(kindOf(c)) === filter)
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
  const remove = (c: Clip) => { const i = order.indexOf(c); setSel(order[i + 1]?.id ?? order[i - 1]?.id ?? null); removeClip(c.id); redraw((n) => n + 1)
    toast('Removed', () => { keepClip(c.id); setSel(c.id); redraw((n) => n + 1); closeToast() }, { strict: true })
  }

  // ⌥⌘V (mac.ts) starts at the newest, whatever was picked last time, and Enter pastes into the app it was pressed in
  const [to, setTo] = useState('')
  const enter = to ? pasteBack : copyBack
  useEffect(() => {
    const ask = () => void pasteTo().then(setTo)
    ask()
    const top = (e: Event) => { if ((e as CustomEvent).detail === 'clips') { setSel(null); ask() } }
    addEventListener('focus', ask)
    addEventListener('stash:menu', top)
    return () => { removeEventListener('stash:menu', top); removeEventListener('focus', ask); leftClips() }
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
      else if (e.key === 'Enter') { e.preventDefault(); void enter(cur) }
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
        <div className="list-head"><b>Clipboard</b><span className="muted" style={{ fontSize: 13 }}>{shown.length}</span>
          {!!clips?.length && filter === 'all' && !needle && <button type="button" className={'btn' + (arm ? ' del' : '')} onClick={() => { if (arm) { void clearClips(); setArm(false) } else setArm(true) }}>{arm ? 'All but pinned?' : 'Clear all'}</button>}</div>
        <div className="chips" role="group" aria-label="Show">
          {FILTERS.map(([k, label]) => <button key={k} type="button" aria-pressed={filter === k} className={'fchip' + (filter === k ? ' on' : '')} onClick={() => setFilter(k)}>{label}</button>)}
        </div>
        <div className="list-body scroll">
          {clips && !shown.length && <p className="muted" style={{ padding: '8px 12px', fontSize: 14 }}>{needle || filter !== 'all' ? 'Nothing copied matches.' : 'Nothing copied yet. Copy something anywhere on this Mac and it shows up here.'}</p>}
          {groups.map((g) => (
            <div key={g.label}>
              <div className="clip-day">{g.label}</div>
              {g.clips.map((c) => <ClipRow key={c.id} c={c} on={c.id === cur?.id} secret={hidden(c)} pick={setSel} enter={enter} />)}
            </div>
          ))}
        </div>
        <div className="keys on"><span><b>⌥⌘V</b> from any app, and back</span><span><b>↑↓</b> move</span><span><b>⏎</b> {to ? 'paste' : 'copy'}</span><span><b>P</b> pin</span><span><b>⌫</b> remove</span></div>
      </section>
      {cur ? <ClipPreview c={cur} hidden={hidden(cur)} onReveal={() => reveal(cur.id)} onCopy={() => void copyBack(cur)} to={to} onPaste={() => void pasteBack(cur)} onRemove={() => remove(cur)} />
        : <section className="sheet"><div className="plain"><div><h1>Clipboard</h1><p>What you copy on this Mac shows up here. It stays on this Mac and never syncs.</p></div></div></section>}
    </>
  )
}

function ClipPreview({ c, hidden, onReveal, onCopy, to, onPaste, onRemove }: { c: Clip, hidden: boolean, onReveal: () => void, onCopy: () => void, to: string, onPaste: () => void, onRemove: () => void }) {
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
          <button type="button" className="btn" onClick={() => void pinClip(c.id, !c.pinned)}><Icon d={c.pinned ? PinOff : Pin} size={14} /> {c.pinned ? 'Unpin' : 'Pin'}</button>
          {k === 'link' && <a className="btn" href={c.text} target="_blank" rel="noreferrer" style={{ display: 'inline-flex', alignItems: 'center', gap: 6, textDecoration: 'none' }}><Icon d={ExternalLink} size={14} /> Open</a>}
          {k === 'email' && <a className="btn" href={'mailto:' + c.text.trim()} style={{ display: 'inline-flex', alignItems: 'center', textDecoration: 'none' }}>Write</a>}
          <button type="button" className="btn" aria-label="Remove" title="Remove" onClick={onRemove}><Icon d={Trash2} size={14} /></button>
          <button type="button" className={'btn' + (to ? '' : ' primary')} style={to ? undefined : { height: 32, marginTop: 0 }} onClick={onCopy}>Copy</button>
          {to && <button type="button" className="btn primary" style={{ height: 32, marginTop: 0 }} title={`Paste into ${to}`} onClick={onPaste}>Paste</button>}
        </span>
      </div>
      <div className="sheet-scroll scroll">
        <div className="clip-view">
          {hidden ? (
            <div className="clip-secret">
              <Icon d={Lock} size={20} />
              <p>This looks like a one-time code or a key, or has one in it, so it is hidden. It is kept on this Mac only, and removed after an hour unless you pin it.</p>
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
        <span className="lockup tall"><Mark /><span className="wordmark">stash</span></span>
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
  // another page: what is on its panels comes up a little, the panels stay. Canvases have their own, and what is searched is just there
  const page = useRef<HTMLDivElement>(null), paged = useRef(s.view.kind)
  useLayoutEffect(() => {
    const k = s.view.kind, same = paged.current === k
    paged.current = k
    if (same || k === 'board' || k === 'notes' || calm()) return
    for (const e of page.current?.querySelectorAll(':scope > section > *') ?? []) e.animate([{ opacity: 0, transform: 'translateY(8px)' }, { opacity: 1, transform: 'none' }], { duration: 300, easing: EASE })
  }, [s.view.kind])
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
  const [opened, setOpened] = useState<{ id: string, q: string, line?: number } | null>(null)
  const openNote = (id: string, q = getState().q) => { select(id); setReading(true); setOpened(q.trim() ? { id, q } : null) }
  const goNote = (id: string, folder: string | null) => { keepReading.current = true; setView(folder ? { kind: 'notes', folder, tag: null } : { kind: 'notes', folder: null, tag: null, only: 'inbox' }); select(id) }
  /* New makes the note at once, in the folder open in the sidebar, with the cursor in its title.
     Drawn before the focus and not after a timeout: a phone opens its keyboard only within the tap. */
  const fresh = useRef<string | null>(null)
  const dropBlank = (id: string | null) => {
    const n = getState().doc.notes.find((x) => x.id === id)
    if (n && !n.due && !n.done && !n.body.replace(/^#/, '').trim()) purge(n.id)
  }
  // New is a card on its folder's canvas, named in its place; one left without a name goes again. A phone has no canvas: a page there
  const [naming, setNaming] = useState<string | null>(null)
  const named = () => {
    setNaming(null); dropBlank(naming)
    // as after the title in a note: links to another note of that name keep meaning that one
    const n = getState().doc.notes.find((x) => x.id === naming)
    if (n) relinkAll(n.id, '', titleOf(n))
  }
  const newNote = (folder: string | null, title = '', made?: (id: string) => void) => {
    if (!narrow && !title) {
      ;(document.activeElement as HTMLElement | null)?.blur()   // the card being named is done first
      flushSync(() => { const id = create('', folder); made?.(id); goFolder(folder); setNaming(id) })
      document.querySelector<HTMLElement>('.bd-name')?.focus({ preventScroll: true })
      return
    }
    const last = fresh.current
    flushSync(() => { const id = create(title, folder); made?.(id); fresh.current = id; goNote(id, folder); setReading(true); setDrawer(false); dropBlank(last) })
    if (title) editorFocus.current?.(true); else document.querySelector<HTMLElement>('.title')?.focus()
  }
  // a phone has one column: the folder's notes as a list there
  const goFolder = (folder: string | null) => setView(!narrow ? { kind: 'board', folder } : folder ? { kind: 'notes', folder, tag: null } : { kind: 'notes', folder: null, tag: null, only: 'inbox' })
  const actRef = useRef({ openNote, goNote, goFolder, setMenu, setDragging, newNote, named })
  actRef.current = { openNote, goNote, goFolder, setMenu, setDragging, newNote, named }
  const rowAct = useMemo<RowActions>(() => ({
    add: (folder, made) => actRef.current.newNote(folder, '', made),
    open: (id) => actRef.current.openNote(id),
    // the folder whose canvas lies under the open note: the note is closed
    folder: (id) => { if (closeRef.current && id === underRef.current) closeRef.current(); else actRef.current.goFolder(id) },
    // from the sidebar: the note's own folder becomes the place, so a title typed next is made there
    go: (id) => { const f = getState().doc.notes.find((n) => n.id === id)?.folder ?? null; actRef.current.goNote(id, f) },
    menu: (id, x, y) => { if (getState().view.kind !== 'board') select(id); actRef.current.setMenu({ id, x, y }) },
    drag: (id) => actRef.current.setDragging(id),
    named: () => actRef.current.named(),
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
  // the note being read is gone: the next one to arrive must not open by itself
  const none = !cur
  useEffect(() => { if (none) setReading(false) }, [none])
  const q = s.q.trim()
  const typed = useMemo(() => (dq.trim() ? { q: dq } : null), [dq])
  const find = opened && opened.id === cur?.id && (!q || opened.q === s.q) ? opened : typed
  // read once: coming back to the note later is not coming from the search
  useEffect(() => { setOpened((o) => (o && o.id !== cur?.id ? null : o)) }, [cur?.id])
  // New goes into the folder on screen, or the open note's
  const intoId = s.view.kind === 'board' ? s.view.folder : cur?.folder
  const into = s.doc.folders.some((f) => f.id === intoId) ? intoId! : null
  // a new note left with nothing in it was a slip, not a note
  useEffect(() => {
    const id = fresh.current
    if (!id || (id === cur?.id && (!narrow || reading))) return
    fresh.current = null
    dropBlank(id)
  }, [cur?.id, narrow, reading])

  // a note opens over its folder's canvas, but for a search, a tag and a phone; deleted, the canvas is left
  const onCanvas = !narrow && !!cur && !q && !(s.view.kind === 'notes' && s.view.tag)
  const homeOf = (n: Note) => (homeless(s.doc)(n) ? null : n.folder)
  const toCanvas = () => { const n = cur!; morph(sheetOf, () => goFolder(homeOf(n)), cardOf(n.id)) }
  const board = s.view.kind === 'board' ? s.view.folder : onCanvas ? homeOf(cur!) : undefined
  const closeRef = useRef<(() => void) | null>(null)
  closeRef.current = onCanvas ? toCanvas : null
  const underRef = useRef<string | null | undefined>(undefined)
  underRef.current = board
  const del = (id: string) => { const to = onCanvas && cur?.id === id ? homeOf(cur) : undefined; remove(id); if (to !== undefined) goFolder(to) }
  const delRef = useRef(del)
  delRef.current = del
  const canvas = useMemo<BoardActions>(() => ({ ...rowAct, open: (id) => morph(cardOf(id), () => rowAct.go(id), sheetOf) }), [rowAct])
  // the canvas left by a key, with no blur to end the naming
  useEffect(() => { if (naming && s.view.kind !== 'board') named() }, [naming, s.view]) // eslint-disable-line react-hooks/exhaustive-deps
  // its folder deleted, here or on another device: its notes are in the Inbox now
  const lost = s.view.kind === 'board' && !!s.view.folder && !s.doc.folders.some((f) => f.id === (s.view as { folder: string }).folder)
  useLayoutEffect(() => { if (lost) goFolder(null) }, [lost]) // eslint-disable-line react-hooks/exhaustive-deps
  // a window dragged that narrow shows the same folder as a list
  useEffect(() => { if (narrow && s.view.kind === 'board') goFolder(s.view.folder) }, [narrow, s.view]) // eslint-disable-line react-hooks/exhaustive-deps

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
  // Settings' text size, for the notes (--text in app.css)
  useEffect(() => { document.documentElement.style.setProperty('--text', { small: '0.88', normal: '1', large: '1.14' }[s.ui.text ?? 'normal']) }, [s.ui.text])

  // keys that work everywhere
  // New note in the menu bar (mac.ts)
  useEffect(() => {
    const add = () => { if (getState().auth !== false && !document.querySelector('dialog[open]')) rowAct.add(into) }
    addEventListener('stash:new', add)
    return () => removeEventListener('stash:new', add)
  }, [rowAct, into])
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (document.querySelector('dialog[open]')) return   // the note behind an open box is not what the keys are for
      const mod = e.metaKey || e.ctrlKey
      const typing = (e.target as HTMLElement).closest('input, textarea, select, .cm-editor')
      /* ⌘F, what most Mac apps use; ⌘/ still works, by the character and by the key that types it where
         "/" is shifted (⇧7 on a German keyboard, which reaches the page as "7" once ⌘ is held). */
      if (mod && (e.key.toLowerCase() === 'f' || e.key === '/' || (e.shiftKey && e.code === 'Digit7'))) { e.preventDefault(); toSearch() }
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
      else if (mod && e.key === 'Backspace' && !typing && cur) { e.preventDefault(); delRef.current(cur.id) }
      // Esc is first for what lies over the note, a menu or a field of its own
      else if (e.key === 'Escape' && closeRef.current && !e.defaultPrevented && !e.isComposing && !document.querySelector('.menu') && !(e.target as HTMLElement).closest('input')) { e.preventDefault(); closeRef.current() }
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

  // at the top of the sidebar; on a phone, where that is a drawer, in the top bar
  const field = (
    <label className="search">
      <Icon d={P.search} />
      <input ref={search} type="text" aria-label={v.kind === 'clips' ? 'Search clipboard' : 'Search notes'} placeholder={v.kind === 'clips' ? 'Search clipboard' : 'Search notes'} value={s.q}
        onChange={(e) => { setQuery(e.target.value); setReading(false) /* a phone: the results, not the note over them */ }} onKeyDown={onSearchKey} onFocus={() => setFocus(true)} onBlur={() => setFocus(false)} />
      <span className="hint">{!s.q && !focus && <kbd className="cap">⌘F</kbd>}</span>
      {s.q && <button type="button" className="icon" aria-label="Clear the search" onMouseDown={(e) => e.preventDefault()} onClick={() => { setQuery(''); search.current?.focus() }}><Icon d={X} size={14} /></button>}
    </label>
  )
  const toList = narrow ? () => setReading(false) : undefined
  const sheet = cur && <Broke key={cur.id} note onBack={toList}><NoteSheet s={s} note={cur} find={find} focusRef={editorFocus} onBack={toList} onClose={onCanvas ? toCanvas : undefined} /></Broke>
  return (
    <div className={'app' + (narrow ? ' small' : s.ui.sidebar ? '' : ' wide')}>
      <header className="top">
        <div className="brand">
          <span className="lockup"><Mark />{s.sync === 'offline' ? <span className="muted" style={{ fontSize: 13 }} title="Changes are kept on this device and go up when the server answers again">Offline</span> : <span className="wordmark">stash</span>}</span>
          <button type="button" className="icon" aria-label="Show or hide the sidebar" title="Sidebar ⌘\" onClick={() => (narrow ? setDrawer(!drawer) : setUi({ sidebar: !s.ui.sidebar }))}><Icon d={P.side} size={17} /></button>
        </div>
        {field}
      </header>

      <div className="body">
        {narrow && drawer && <div className="scrim" onClick={() => setDrawer(false)} />}
        <Sidebar s={s} off={narrow ? !drawer : !s.ui.sidebar} dragging={dragging} act={rowAct} cur={cur?.id} into={into} />
        {!narrow && <Rail s={s} off={s.ui.sidebar} act={rowAct} into={into} />}
        <div ref={page} className={'page' + (s.ui.sidebar ? '' : ' narrow') + (reading && cur ? ' reading' : '')}><Broke key={board !== undefined && !narrow ? 'board' : v.kind}>
          {board !== undefined && !narrow && <Board key={board ?? 'inbox'} doc={s.doc} saved={boardOf(s, board)} folder={board} naming={naming} under={onCanvas} open={onCanvas ? cur?.id : undefined} act={canvas} />}
          {onCanvas && <Over close={toCanvas}>{sheet}</Over>}
          {v.kind === 'notes' && !onCanvas && (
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
              {sheet ?? (!narrow && <section className="sheet"><div className="plain"><div><h1>No note open</h1><p><button type="button" className="btn" onClick={() => rowAct.add(into)}>New note</button></p></div></div></section>)}
            </>
          )}
          {v.kind === 'due' && <DueSheet s={s} go={({ note, line }) => {
            goNote(note.id, homeless(s.doc)(note) ? null : note.folder); setReading(true)
            // at its line, counted without the title above the text
            setOpened(line === null ? null : { id: note.id, q: '', line: line - (note.body.split('\n').length - textOf(note).split('\n').length) })
          }} />}
          {v.kind === 'subs' && <SubsSheet s={s} />}
          {v.kind === 'trash' && <TrashSheet s={s} go={(id) => { const n = s.doc.notes.find((x) => x.id === id); goNote(id, n && !homeless(s.doc)(n) ? n.folder : null); setReading(true) }} />}
          {v.kind === 'settings' && <SettingsSheet s={s} />}
          {v.kind === 'clips' && <ClipsView q={s.q} />}
          {v.kind === 'writing' && <WritingSheet />}
          {v.kind === 'agents' && <AgentsSheet cost={s.ui.cost !== false} />}
          {v.kind === 'bots' && <BotsSheet onGone={toNotes} />}
        </Broke></div>
      </div>

      {menu && <NoteMenu s={s} at={menu} id={menu.id} onDelete={del} onClose={() => setMenu(null)} />}
      <Toasts t={s.toast} />
    </div>
  )
}

